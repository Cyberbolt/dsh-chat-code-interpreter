/**
 * Assemble the canonical tool result from a sandbox outcome and its prints.
 * @module dsh-chat-code-interpreter/output
 */

import type {
  CollectedOutput,
  RunPythonArgs,
  RunPythonOutput,
  SandboxFeedOutcome,
} from '../core/contracts.js';
import { TRACEBACK_LIMIT_CHARS, VALUE_LIMIT_CHARS } from '../core/limits.js';
import { renderValue } from './normalize.js';

/** Inputs of one canonical result. */
export interface BuildOutputInput {
  /** Validated model arguments. */
  readonly args: RunPythonArgs;
  /** Draft modules present before this run. */
  readonly drafts: ReadonlyMap<string, string>;
  /** Sandbox outcome. */
  readonly outcome: SandboxFeedOutcome;
  /** Bounded captured prints. */
  readonly prints: CollectedOutput;
}

/**
 * Build the canonical JSON value of one `run_python` call.
 * @param input - arguments, drafts, outcome, and prints.
 * @returns the JSON-safe result described by the tool's output schema.
 */
export function buildOutput(input: BuildOutputInput): RunPythonOutput {
  const drafts = [...input.drafts.keys()].sort();
  const saved = input.args.saveAs ?? '';
  const reset = input.args.reset === true;
  const common = {
    stdout: input.prints.stdout,
    stderr: input.prints.stderr,
    drafts,
    saved,
    reset,
    restored: input.outcome.restored,
  };
  if (input.outcome.kind === 'ok') {
    return {
      ...common,
      ok: true,
      value: renderValue(input.outcome.value, VALUE_LIMIT_CHARS).text,
      traceback: '',
      error_type: '',
      hint: '',
      fresh: input.outcome.fresh,
    };
  }
  return {
    ...common,
    ok: false,
    value: '',
    traceback: input.outcome.traceback.slice(0, TRACEBACK_LIMIT_CHARS),
    error_type: input.outcome.errorType,
    hint: input.outcome.hint,
    fresh: input.outcome.fresh,
  };
}
