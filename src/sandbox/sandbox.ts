/**
 * Monty pool and per-DSH-session REPL management.
 *
 * One DSH session owns one Monty session (one worker) so globals persist
 * across calls. Sessions are bounded, and the least recently used idle one is
 * hibernated to the Harness cache so its variables normally come back on the
 * next call. An aborted call discards its session, and an unexpected worker
 * loss marks the next call as fresh.
 * @module dsh-chat-code-interpreter/sandbox
 */

import { abortReason, raceAbort } from '../core/abort.js';
import type { Monty as MontyPool, MontySession } from '@pydantic/monty';
import type { MountDir as MontyMount } from '@pydantic/monty/node';
import {
  SandboxUnavailableError,
  type Logger,
  type SandboxFeedOutcome,
  type SandboxFeedRequest,
  type SandboxHost,
} from '../core/contracts.js';
import { classifySandboxError } from './errors.js';
import {
  CHECKOUT_TIMEOUT_SECS,
  FEED_LIMIT_SECS,
  MAX_LIVE_SESSIONS,
  MAX_MEMORY_BYTES,
  MAX_PROCESSES,
  MAX_RECURSION_DEPTH,
  MAX_SNAPSHOT_BYTES,
  MAX_TOTAL_SLEEP_SECS,
  MOUNT_WRITE_BYTES_LIMIT,
  REQUEST_TIMEOUT_SECS,
  SCRIPT_NAME,
  SNAPSHOT_DUMP_TIMEOUT_MS,
  WORK_DIR,
} from '../core/limits.js';
import { loadMonty, type MontyModule } from './monty-loader.js';
import { FileSnapshotStore, type SnapshotRead, type SnapshotStore } from './snapshots.js';
import { messageOf } from '../core/text.js';

interface SessionEntry {
  readonly session: MontySession;
  busy: boolean;
  lastUsed: number;
}

/** Outcome of trying to hibernate one session for capacity. */
interface HibernateResult {
  /** Whether this caller owned the session's teardown. */
  readonly handled: boolean;
  /** Whether the session's state reached the snapshot store. */
  readonly saved: boolean;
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
  readonly snapshots?: SnapshotStore;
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
  readonly #snapshots: SnapshotStore;
  readonly #sessions = new Map<string, SessionEntry>();
  readonly #tombstones = new Set<string>();
  /**
   * Hibernations in flight. A call for the same session waits for its dump
   * before deciding whether to restore, so it never sees a half-hibernated
   * session or writes a snapshot that belongs to an older state.
   */
  readonly #hibernating = new Map<string, Promise<HibernateResult>>();
  /** Snapshots this instance wrote; removed when the plugin tears down. */
  readonly #ownedSnapshots = new Set<string>();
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
    this.#snapshots = options.snapshots ?? new FileSnapshotStore();
  }

  async feed(request: SandboxFeedRequest): Promise<SandboxFeedOutcome> {
    if (this.#disposed)
      throw new SandboxUnavailableError('the Python interpreter is shutting down');
    if (request.signal.aborted) throw abortReason(request.signal);
    const { entry, fresh, restored } = await this.#acquire(request.sessionId, request.reset);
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
        return { kind: 'ok', value, fresh, restored };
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
            restored,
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
    await this.#settleHibernation(sessionId);
    this.#tombstones.delete(sessionId);
    await this.#forgetSnapshot(sessionId);
    const entry = this.#sessions.get(sessionId);
    if (entry === undefined) return;
    this.#sessions.delete(sessionId);
    await closeSession(entry.session, this.#logger);
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    await Promise.allSettled([...this.#hibernating.values()]);
    const entries = [...this.#sessions.values()];
    this.#sessions.clear();
    this.#tombstones.clear();
    await Promise.allSettled(entries.map((entry) => entry.session.close()));
    // Hibernation is process-local: teardown leaves nothing behind for a
    // later process to mistake for live state.
    await Promise.allSettled(
      [...this.#ownedSnapshots].map((sessionId) => this.#snapshots.delete(sessionId)),
    );
    this.#ownedSnapshots.clear();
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

  async sweepSnapshots(now: number): Promise<number> {
    try {
      return await this.#snapshots.sweep(now);
    } catch (error) {
      this.#logger?.warn(
        `chat-code-interpreter: could not sweep hibernation snapshots: ${messageOf(error)}`,
      );
      return 0;
    }
  }

  async #acquire(
    sessionId: string,
    reset: boolean,
  ): Promise<{ entry: SessionEntry; fresh: boolean; restored: boolean }> {
    await this.#settleHibernation(sessionId);
    const existing = this.#sessions.get(sessionId);
    if (!reset && existing !== undefined) {
      existing.busy = true;
      existing.lastUsed = Date.now();
      return { entry: existing, fresh: false, restored: false };
    }
    if (existing !== undefined) await this.#discard(sessionId, false);

    let fresh = reset ? false : this.#tombstones.delete(sessionId);
    let restored = false;
    let snapshot: Uint8Array | undefined;
    if (reset) {
      await this.#forgetSnapshot(sessionId);
    } else {
      const read = await this.#readSnapshot(sessionId);
      if (read.kind === 'state') {
        snapshot = read.bytes;
      } else if (read.kind === 'unusable') {
        this.#ownedSnapshots.delete(sessionId);
        fresh = true;
        this.#logger?.warn(
          `chat-code-interpreter: could not use a hibernated interpreter session (${read.reason}); starting a fresh one`,
        );
      } else if (this.#ownedSnapshots.has(sessionId)) {
        // The cache pruned or swept a snapshot this process wrote, so the
        // session's variables are gone even though the file is simply absent.
        this.#ownedSnapshots.delete(sessionId);
        fresh = true;
        this.#logger?.warn(
          'chat-code-interpreter: a hibernation snapshot disappeared from the cache; starting a fresh one',
        );
      }
    }
    this.#tombstones.delete(sessionId);

    await this.#ensureCapacity(sessionId);
    const pool = await this.#getPool();
    let session = await this.#checkout(pool);
    if (snapshot !== undefined) {
      try {
        await session.loadSession(snapshot);
        await this.#forgetSnapshot(sessionId);
        fresh = false;
        restored = true;
      } catch (error) {
        this.#logger?.warn(
          `chat-code-interpreter: could not restore a hibernated interpreter session (${messageOf(error)}); starting a fresh one`,
        );
        await this.#forgetSnapshot(sessionId);
        await closeSession(session, this.#logger);
        // A failed load poisons the worker session, so the fresh start needs a
        // new checkout instead of a retry on the same one.
        session = await this.#checkout(pool);
        fresh = true;
      }
    }
    // Marked busy before publishing: capacity eviction between this return and
    // the feed's own bookkeeping must not close the session being prepared.
    const entry: SessionEntry = { session, busy: true, lastUsed: Date.now() };
    this.#sessions.set(sessionId, entry);
    return { entry, fresh, restored };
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
      const result = await this.#hibernate(victim);
      if (!result.handled) return;
      this.#logger?.warn(
        result.saved
          ? `chat-code-interpreter: hibernated the least recently used interpreter session (${victim})`
          : `chat-code-interpreter: closed the least recently used interpreter session (${victim}) and lost its variables`,
      );
    }
  }

  #hibernate(sessionId: string): Promise<HibernateResult> {
    const pending = this.#hibernating.get(sessionId);
    if (pending !== undefined) return pending.then((result) => ({ ...result }));
    const entry = this.#sessions.get(sessionId);
    if (entry === undefined || entry.busy) {
      return Promise.resolve({ handled: false, saved: false });
    }
    // Claim the entry synchronously so concurrent callers cannot hibernate or
    // check out the same session twice.
    this.#sessions.delete(sessionId);
    const task = this.#capture(sessionId, entry)
      .then((result) => {
        // A failed hibernation lost the session; its next call must say so.
        if (!result.saved) this.#tombstones.add(sessionId);
        return result;
      })
      .finally(() => {
        if (this.#hibernating.get(sessionId) === task) this.#hibernating.delete(sessionId);
      });
    this.#hibernating.set(sessionId, task);
    return task;
  }

  async #capture(sessionId: string, entry: SessionEntry): Promise<HibernateResult> {
    try {
      const dump = await raceAbort(
        entry.session.dump(),
        AbortSignal.timeout(SNAPSHOT_DUMP_TIMEOUT_MS),
      );
      if (dump.byteLength > MAX_SNAPSHOT_BYTES) {
        this.#logger?.warn(
          `chat-code-interpreter: the interpreter state is too large to hibernate (${dump.byteLength} bytes)`,
        );
        return { handled: true, saved: false };
      }
      await this.#snapshots.write(sessionId, dump);
      this.#ownedSnapshots.add(sessionId);
      return { handled: true, saved: true };
    } catch (error) {
      this.#logger?.warn(
        `chat-code-interpreter: could not hibernate an interpreter session: ${messageOf(error)}`,
      );
      return { handled: true, saved: false };
    } finally {
      await closeSession(entry.session, this.#logger);
    }
  }

  async #settleHibernation(sessionId: string): Promise<void> {
    const pending = this.#hibernating.get(sessionId);
    if (pending !== undefined) await pending;
  }

  async #readSnapshot(sessionId: string): Promise<SnapshotRead> {
    try {
      return await this.#snapshots.read(sessionId);
    } catch (error) {
      return { kind: 'unusable', reason: messageOf(error) };
    }
  }

  async #forgetSnapshot(sessionId: string): Promise<void> {
    this.#ownedSnapshots.delete(sessionId);
    try {
      await this.#snapshots.delete(sessionId);
    } catch (error) {
      this.#logger?.warn(
        `chat-code-interpreter: could not remove a hibernation snapshot: ${messageOf(error)}`,
      );
    }
  }

  async #discard(sessionId: string, lose: boolean): Promise<void> {
    if (lose) this.#tombstones.add(sessionId);
    const entry = this.#sessions.get(sessionId);
    if (entry === undefined) return;
    this.#sessions.delete(sessionId);
    await closeSession(entry.session, this.#logger);
  }

  async #checkout(pool: MontyPool): Promise<MontySession> {
    try {
      return await pool.checkout({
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

/**
 * Close one Monty session, logging a failure instead of propagating it.
 * @param session - session to close.
 * @param logger - optional diagnostics sink.
 */
async function closeSession(session: MontySession, logger: Logger | undefined): Promise<void> {
  try {
    await session.close();
  } catch (error) {
    logger?.warn(
      `chat-code-interpreter: could not close an interpreter session: ${messageOf(error)}`,
    );
  }
}
