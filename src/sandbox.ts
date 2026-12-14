/**
 * Monty pool and per-DSH-session REPL management.
 *
 * One DSH session owns one Monty session (one worker) so globals persist
 * across calls. Sessions are bounded and closed least-recently-used first; an
 * aborted call discards its session, and an unexpected worker loss marks the
 * next call as fresh.
 * @module dsh-chat-code-interpreter/sandbox
 */

import { abortReason, raceAbort } from './abort.js';
import type { Monty as MontyPool, MontySession } from '@pydantic/monty';
import type { MountDir as MontyMount } from '@pydantic/monty/node';
import {
  SandboxUnavailableError,
  type Logger,
  type SandboxFeedOutcome,
  type SandboxFeedRequest,
  type SandboxHost,
} from './contracts.js';
import { classifySandboxError } from './errors.js';
import {
  CHECKOUT_TIMEOUT_SECS,
  FEED_LIMIT_SECS,
  MAX_LIVE_SESSIONS,
  MAX_MEMORY_BYTES,
  MAX_PROCESSES,
  MAX_RECURSION_DEPTH,
  MAX_TOTAL_SLEEP_SECS,
  MOUNT_WRITE_BYTES_LIMIT,
  REQUEST_TIMEOUT_SECS,
  SCRIPT_NAME,
  WORK_DIR,
} from './limits.js';
import { loadMonty, type MontyModule } from './monty-loader.js';
import { messageOf } from './text.js';

interface SessionEntry {
  readonly session: MontySession;
  busy: boolean;
  lastUsed: number;
}

/** Tunables used by tests; production values come from `limits.ts`. */
export interface MontySandboxOptions {
  readonly loader?: () => Promise<MontyModule>;
  readonly logger?: Logger;
  readonly feedLimitSecs?: number;
  readonly requestTimeoutSecs?: number;
  readonly checkoutTimeoutSecs?: number;
  readonly maxProcesses?: number;
  readonly maxLiveSessions?: number;
}

/** Sandbox host backed by a Monty worker pool. */
export class MontySandbox implements SandboxHost {
  readonly #load: () => Promise<MontyModule>;
  readonly #logger: Logger | undefined;
  readonly #feedLimitSecs: number;
  readonly #requestTimeoutSecs: number;
  readonly #checkoutTimeoutSecs: number;
  readonly #maxProcesses: number;
  readonly #maxLiveSessions: number;
  readonly #sessions = new Map<string, SessionEntry>();
  readonly #tombstones = new Set<string>();
  #module: MontyModule | undefined;
  #pool: Promise<MontyPool> | undefined;
  #poolValue: MontyPool | undefined;
  #disposed = false;

  constructor(options: MontySandboxOptions = {}) {
    this.#load = options.loader ?? loadMonty;
    this.#logger = options.logger;
    this.#feedLimitSecs = options.feedLimitSecs ?? FEED_LIMIT_SECS;
    this.#requestTimeoutSecs = options.requestTimeoutSecs ?? REQUEST_TIMEOUT_SECS;
    this.#checkoutTimeoutSecs = options.checkoutTimeoutSecs ?? CHECKOUT_TIMEOUT_SECS;
    this.#maxProcesses = options.maxProcesses ?? MAX_PROCESSES;
    this.#maxLiveSessions = options.maxLiveSessions ?? MAX_LIVE_SESSIONS;
  }

  async feed(request: SandboxFeedRequest): Promise<SandboxFeedOutcome> {
    if (this.#disposed)
      throw new SandboxUnavailableError('the Python interpreter is shutting down');
    if (request.signal.aborted) throw abortReason(request.signal);
    const { entry, fresh } = await this.#acquire(request.sessionId, request.reset);
    try {
      const module = this.#module;
      if (module === undefined)
        throw new SandboxUnavailableError('the Python interpreter is not loaded');
      let mount: MontyMount;
      try {
        mount = new module.MountDir({
          hostPath: request.stagingDir,
          virtualPath: WORK_DIR,
          mode: 'overlay',
          writeBytesLimit: MOUNT_WRITE_BYTES_LIMIT,
        });
      } catch (error) {
        throw new SandboxUnavailableError(
          `could not mount the scratch directory: ${messageOf(error)}`,
          { cause: error },
        );
      }
      try {
        const value = await raceAbort(
          entry.session.feedRun(request.code, {
            cwd: WORK_DIR,
            mount,
            printCallback: request.onPrint,
          }),
          request.signal,
        );
        return { kind: 'ok', value, fresh };
      } catch (error) {
        if (request.signal.aborted) {
          void this.#discard(request.sessionId, false);
          throw abortReason(request.signal);
        }
        const failure = classifySandboxError(error);
        if (failure.kind === 'python') {
          return {
            kind: 'python-error',
            errorType: failure.errorType,
            traceback: failure.traceback,
            hint: failure.hint,
            fresh,
          };
        }
        await this.#discard(request.sessionId, true);
        throw new SandboxUnavailableError(failure.message, { cause: error });
      } finally {
        try {
          mount.close();
        } catch {
          // Closing an overlay mount only matters for the Windows directory handle.
        }
      }
    } finally {
      entry.busy = false;
      entry.lastUsed = Date.now();
    }
  }

  async release(sessionId: string): Promise<void> {
    this.#tombstones.delete(sessionId);
    const entry = this.#sessions.get(sessionId);
    if (entry === undefined) return;
    this.#sessions.delete(sessionId);
    try {
      await entry.session.close();
    } catch (error) {
      this.#logger?.warn(
        `chat-code-interpreter: could not close an interpreter session: ${messageOf(error)}`,
      );
    }
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    const entries = [...this.#sessions.values()];
    this.#sessions.clear();
    this.#tombstones.clear();
    await Promise.allSettled(entries.map((entry) => entry.session.close()));
    const pool = this.#poolValue;
    this.#poolValue = undefined;
    this.#pool = undefined;
    if (pool !== undefined) {
      try {
        await pool.close();
      } catch (error) {
        this.#logger?.warn(
          `chat-code-interpreter: could not close the worker pool: ${messageOf(error)}`,
        );
      }
    }
  }

  async #acquire(
    sessionId: string,
    reset: boolean,
  ): Promise<{ entry: SessionEntry; fresh: boolean }> {
    const existing = this.#sessions.get(sessionId);
    if (!reset && existing !== undefined) {
      existing.busy = true;
      existing.lastUsed = Date.now();
      return { entry: existing, fresh: false };
    }
    if (existing !== undefined) await this.#discard(sessionId, false);
    const fresh = reset ? false : this.#tombstones.delete(sessionId);
    await this.#ensureCapacity(sessionId);
    const pool = await this.#getPool();
    let session: MontySession;
    try {
      session = await pool.checkout({
        scriptName: SCRIPT_NAME,
        limits: {
          maxMemory: MAX_MEMORY_BYTES,
          maxFeedDurationSecs: this.#feedLimitSecs,
          maxTotalSleepSecs: MAX_TOTAL_SLEEP_SECS,
          maxRecursionDepth: MAX_RECURSION_DEPTH,
        },
      });
    } catch (error) {
      throw new SandboxUnavailableError(
        `could not start the Python interpreter: ${messageOf(error)}`,
        { cause: error },
      );
    }
    // Marked busy before publishing: capacity eviction between this return and
    // the feed's own bookkeeping must not close the session being prepared.
    const entry: SessionEntry = { session, busy: true, lastUsed: Date.now() };
    this.#sessions.set(sessionId, entry);
    return { entry, fresh };
  }

  async #ensureCapacity(keep: string): Promise<void> {
    while (this.#sessions.size >= this.#maxLiveSessions) {
      let victim: string | undefined;
      let oldest = Number.POSITIVE_INFINITY;
      for (const [id, entry] of this.#sessions) {
        if (id === keep || entry.busy) continue;
        if (entry.lastUsed < oldest) {
          oldest = entry.lastUsed;
          victim = id;
        }
      }
      if (victim === undefined) return;
      await this.#discard(victim, true);
      this.#logger?.warn(
        `chat-code-interpreter: closed the least recently used interpreter session (${victim})`,
      );
    }
  }

  async #discard(sessionId: string, lose: boolean): Promise<void> {
    if (lose) this.#tombstones.add(sessionId);
    const entry = this.#sessions.get(sessionId);
    if (entry === undefined) return;
    this.#sessions.delete(sessionId);
    try {
      await entry.session.close();
    } catch (error) {
      this.#logger?.warn(
        `chat-code-interpreter: could not close an interpreter session: ${messageOf(error)}`,
      );
    }
  }

  #getPool(): Promise<MontyPool> {
    if (this.#poolValue !== undefined) return Promise.resolve(this.#poolValue);
    this.#pool ??= this.#load()
      .then((module) => {
        this.#module = module;
        return module.Monty.create({
          minProcesses: 0,
          preWarm: 0,
          maxProcesses: this.#maxProcesses,
          checkoutTimeout: this.#checkoutTimeoutSecs,
          requestTimeout: this.#requestTimeoutSecs,
        });
      })
      .then((pool) => {
        this.#poolValue = pool;
        return pool;
      })
      .catch((error: unknown) => {
        this.#pool = undefined;
        throw new SandboxUnavailableError(
          `could not load the Python interpreter (${messageOf(error)}); reinstall the plugin so its @pydantic/monty platform package is present`,
          { cause: error },
        );
      });
    return this.#pool;
  }
}
