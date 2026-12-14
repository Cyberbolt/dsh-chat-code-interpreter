/**
 * Orchestrates one `run_python` call: fold drafts, stage them, feed the
 * sandbox, and assemble the canonical result.
 * @module dsh-chat-code-interpreter/runtime
 */

import { abortReason } from '../core/abort.js';
import type {
  CollectedOutput,
  EventSource,
  Logger,
  RunPythonArgs,
  RunPythonOutput,
  SandboxHost,
} from '../core/contracts.js';
import { createOutputCollector } from './collector.js';
import { saveProblem } from '../drafts/drafts.js';
import { STDERR_LIMIT_CHARS, STDOUT_LIMIT_CHARS, STAGING_STALE_MS } from '../core/limits.js';
import { buildOutput } from './output.js';
import type { DraftStore } from '../drafts/session-drafts.js';
import { materializeDrafts, sweepStaging } from './staging.js';
import { messageOf } from '../core/text.js';

/** Dependencies of the interpreter runtime. */
export interface InterpreterRuntimeDeps {
  /** Monty-backed sandbox host. */
  readonly sandbox: SandboxHost;
  /** Per-session draft fold cache. */
  readonly drafts: DraftStore;
  /** Staging cache root. */
  readonly stagingRoot: string;
  /** Optional diagnostics sink. */
  readonly logger?: Logger;
  /** Clock used by the staging sweep. */
  readonly now?: () => number;
}

/** One tool invocation handed to the runtime. */
export interface InterpretRequest {
  /** Validated model arguments. */
  readonly args: RunPythonArgs;
  /** Live session that logs the call and owns the drafts. */
  readonly session: EventSource;
  /** Identity of the call being executed. */
  readonly callId: string;
  /** Caller-owned cancellation. */
  readonly signal: AbortSignal;
}

/** Runs Python snippets and owns the session-scoped sandbox state. */
export class InterpreterRuntime {
  readonly #sandbox: SandboxHost;
  readonly #drafts: DraftStore;
  readonly #stagingRoot: string;
  readonly #logger: Logger | undefined;
  readonly #now: () => number;

  constructor(deps: InterpreterRuntimeDeps) {
    this.#sandbox = deps.sandbox;
    this.#drafts = deps.drafts;
    this.#stagingRoot = deps.stagingRoot;
    this.#logger = deps.logger;
    this.#now = deps.now ?? Date.now;
  }

  /**
   * Execute one call.
   * @param request - arguments, session, call identity, and cancellation.
   * @returns the canonical tool result.
   */
  async run(request: InterpretRequest): Promise<RunPythonOutput> {
    const { args, session, callId, signal } = request;
    if (signal.aborted) throw abortReason(signal);

    const state = await this.#drafts.draftsFor(session, callId);
    if (args.saveAs !== undefined) {
      const problem = saveProblem(state, args.saveAs, args.code);
      if (problem !== undefined) throw new Error(`run_python: ${problem}`);
    }

    const collector = createOutputCollector(STDOUT_LIMIT_CHARS, STDERR_LIMIT_CHARS);
    const staging = await materializeDrafts(this.#stagingRoot, session.id, state.drafts);
    try {
      const outcome = await this.#sandbox.feed({
        sessionId: session.id,
        code: args.code,
        stagingDir: staging.dir,
        reset: args.reset === true,
        signal,
        onPrint: collector.sink,
      });
      const prints: CollectedOutput = collector.result();
      return buildOutput({ args, drafts: state.drafts, outcome, prints });
    } finally {
      await staging.close().catch((error: unknown) => {
        this.#logger?.warn(
          `chat-code-interpreter: could not remove a staging directory: ${messageOf(error)}`,
        );
      });
    }
  }

  /**
   * Release the sandbox state of one DSH session.
   * @param sessionId - DSH session identity.
   */
  async release(sessionId: string): Promise<void> {
    this.#drafts.release(sessionId);
    await this.#sandbox.release(sessionId);
  }

  /** Close every interpreter session and the worker pool. */
  async dispose(): Promise<void> {
    this.#drafts.clear();
    await this.#sandbox.dispose();
  }

  /** Remove staging directories and hibernation snapshots left by an earlier process. */
  async sweepCaches(): Promise<void> {
    const staging = await sweepStaging(this.#stagingRoot, STAGING_STALE_MS, this.#now());
    if (staging > 0) {
      this.#logger?.warn(
        `chat-code-interpreter: removed ${staging} stale staging director${staging === 1 ? 'y' : 'ies'}`,
      );
    }
    const snapshots = await this.#sandbox.sweepSnapshots(this.#now());
    if (snapshots > 0) {
      this.#logger?.warn(
        `chat-code-interpreter: removed ${snapshots} stale hibernation snapshot${snapshots === 1 ? '' : 's'}`,
      );
    }
  }
}
