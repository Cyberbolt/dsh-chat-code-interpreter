/**
 * Shared types for the interpreter runtime, the sandbox host, and the tool
 * definition. Nothing here imports a DSH package at runtime.
 * @module dsh-chat-code-interpreter/contracts
 */

import type { SessionEventView } from '../dsh/contracts.js';

/** Validated model arguments of one `run_python` call. */
export interface RunPythonArgs {
  /** Python source whose trailing expression value is returned. */
  readonly code: string;
  /** Optional module name; records the source for later `import`. */
  readonly saveAs?: string;
  /** Start a fresh interpreter session before this run. */
  readonly reset?: boolean;
}

/** Canonical, JSON-safe tool result. */
export interface RunPythonOutput {
  /** Whether the snippet ran to completion. */
  readonly ok: boolean;
  /** Captured `print` output from stdout. */
  readonly stdout: string;
  /** Captured output from stderr. */
  readonly stderr: string;
  /** Rendered trailing expression value; empty when the snippet had none. */
  readonly value: string;
  /** Python traceback when `ok` is false. */
  readonly traceback: string;
  /** Python exception type name when `ok` is false. */
  readonly error_type: string;
  /** One-line failure prescription when known. */
  readonly hint: string;
  /** Draft modules present before this run. */
  readonly drafts: readonly string[];
  /** Module recorded by this call's `save_as`, if any. */
  readonly saved: string;
  /** Whether this call explicitly replaced the interpreter session. */
  readonly reset: boolean;
  /** Whether a previously usable session was lost before this run. */
  readonly fresh: boolean;
  /** Whether a hibernated interpreter session was restored before this run. */
  readonly restored: boolean;
}

/** Output streams reported by the sandbox print callback. */
export type PrintStream = 'stdout' | 'stderr';

/** Receives batched `print` output from the sandbox. */
export type PrintSink = (stream: PrintStream, text: string) => void;

/** Bounded capture of one run's printed output. */
export interface CollectedOutput {
  /** Captured stdout text, at most the configured limit. */
  readonly stdout: string;
  /** Captured stderr text, at most the configured limit. */
  readonly stderr: string;
  /** Whether any output was dropped. */
  readonly truncated: boolean;
}

/** One feed scheduled against the sandbox host. */
export interface SandboxFeedRequest {
  /** DSH session identity owning the interpreter session. */
  readonly sessionId: string;
  /** Python source to evaluate. */
  readonly code: string;
  /** Directory mounted at `/work` for this feed. */
  readonly stagingDir: string;
  /** Replace the existing interpreter session before running. */
  readonly reset: boolean;
  /** Caller-owned cancellation. */
  readonly signal: AbortSignal;
  /** Receives sandbox print output. */
  readonly onPrint: PrintSink;
}

/** Outcome of one sandbox feed. Infrastructure failures reject instead. */
export type SandboxFeedOutcome =
  | {
      readonly kind: 'ok';
      /** Converted value of the snippet's trailing expression. */
      readonly value: unknown;
      /** Whether a new interpreter session replaced a previously usable one. */
      readonly fresh: boolean;
      /** Whether a hibernated interpreter session was restored before this feed. */
      readonly restored: boolean;
    }
  | {
      readonly kind: 'python-error';
      /** Python exception type name. */
      readonly errorType: string;
      /** Python traceback rendered by the worker. */
      readonly traceback: string;
      /** One-line failure prescription. */
      readonly hint: string;
      /** Whether a new interpreter session replaced a previously usable one. */
      readonly fresh: boolean;
      /** Whether a hibernated interpreter session was restored before this feed. */
      readonly restored: boolean;
    };

/** Sandbox capacity or lifecycle failure, distinct from a Python exception. */
export class SandboxUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SandboxUnavailableError';
  }
}

/** Owns the Monty pool and the per-session REPL state. */
export interface SandboxHost {
  /**
   * Run one snippet in the session's REPL.
   * @param request - source, staging directory, cancellation, and print sink.
   * @returns the converted value or a classified Python failure.
   */
  feed(request: SandboxFeedRequest): Promise<SandboxFeedOutcome>;
  /**
   * Release the interpreter session of one DSH session.
   * @param sessionId - DSH session identity.
   */
  release(sessionId: string): Promise<void>;
  /** Close every interpreter session and the worker pool. */
  dispose(): Promise<void>;
  /**
   * Remove hibernation snapshots and temporary files older than their limits.
   * @param now - current epoch milliseconds.
   * @returns the number of files removed.
   */
  sweepSnapshots(now: number): Promise<number>;
}

/** Structural view of the session events the draft fold needs. */
export interface EventSource {
  /** DSH session identity. */
  readonly id: string;
  /** Number of committed events, i.e. the next sequence number. */
  readonly seq: number;
  /**
   * Read committed events of a half-open range.
   * @param fromSeq - first sequence number to include.
   * @returns frozen events in log order.
   */
  readEvents(fromSeq?: number): Promise<readonly SessionEventView[]>;
}

/** Minimal logging surface the runtime uses. */
export interface Logger {
  warn(message: string): void;
}
