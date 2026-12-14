/**
 * Deterministic fold from committed session events to the draft modules a
 * session owns. The only durable source is a `tool/call` event of this tool
 * with a valid `save_as`, so forks and resumes inherit drafts with the log.
 * @module dsh-chat-code-interpreter/drafts
 */

import { Buffer } from 'node:buffer';
import { isToolCallData } from '../dsh/contracts.js';
import type { SessionEventView } from '../dsh/contracts.js';
import {
  MAX_CODE_CHARS,
  MAX_DRAFTS,
  MAX_DRAFT_BYTES,
  MAX_MODULE_NAME_CHARS,
  MODULE_NAME_PATTERN,
  RUN_PYTHON,
} from '../core/limits.js';

/** Fold state of one session: applied prefix plus the current draft modules. */
export interface DraftFoldState {
  /** Sequence number of the last applied event; -1 before the first event. */
  appliedThrough: number;
  /** Draft source by module name, in first-save order. */
  readonly drafts: Map<string, string>;
  /** Canonical name by lowercased name, to reject case-only collisions. */
  readonly byLowercase: Map<string, string>;
  /** Total UTF-8 bytes of all draft sources. */
  totalBytes: number;
}

/** Whether the fold applied the event, or stopped at the current call. */
export type FoldStep = 'applied' | 'stop';

/**
 * Create the empty fold state of a session.
 * @returns state ready to apply sequence number 0.
 */
export function createFoldState(): DraftFoldState {
  return {
    appliedThrough: -1,
    drafts: new Map(),
    byLowercase: new Map(),
    totalBytes: 0,
  };
}

/**
 * Apply one committed event in order.
 *
 * The event of the call being executed now is never applied: its `save_as`
 * becomes visible to the next call, which keeps `/work` stable and avoids a
 * module importing the version it is currently saving. The fold stops there
 * instead of skipping ahead, so a later event (rare) is re-read next time.
 * @param state - fold state to advance.
 * @param event - next committed event.
 * @param currentCallId - call being executed now.
 * @returns `'applied'` when the state covers the event, `'stop'` otherwise.
 */
export function foldEvent(
  state: DraftFoldState,
  event: SessionEventView,
  currentCallId: string,
): FoldStep {
  if (event.seq !== state.appliedThrough + 1) return 'stop';
  const data = event.type === 'tool/call' ? event.data : undefined;
  if (isToolCallData(data) && data.name === RUN_PYTHON) {
    if (data.callId === currentCallId) return 'stop';
    const save = parseSaveArguments(data.arguments);
    if (save !== undefined && saveProblem(state, save.name, save.code) === undefined) {
      applyDraft(state, save.name, save.code);
    }
  }
  state.appliedThrough = event.seq;
  return 'applied';
}

/**
 * Read the persisted side of one `run_python` call.
 * @param argumentsJson - raw arguments string recorded in the session log.
 * @returns the module name and source, or undefined when the call did not save.
 */
export function parseSaveArguments(
  argumentsJson: string,
): { readonly name: string; readonly code: string } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(argumentsJson);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  const name = record['save_as'];
  const code = record['code'];
  if (
    typeof name !== 'string' ||
    name.length > MAX_MODULE_NAME_CHARS ||
    !MODULE_NAME_PATTERN.test(name)
  )
    return undefined;
  if (typeof code !== 'string' || code.length === 0 || code.length > MAX_CODE_CHARS)
    return undefined;
  return { name, code };
}

/**
 * Explain why recording one draft would violate the session's limits.
 * @param state - current fold state.
 * @param name - module name to record.
 * @param code - module source to record.
 * @returns a model-readable problem, or undefined when the save is allowed.
 */
export function saveProblem(state: DraftFoldState, name: string, code: string): string | undefined {
  const existing = state.drafts.get(name);
  const sameName = state.byLowercase.get(name.toLowerCase());
  if (existing === undefined && sameName !== undefined && sameName !== name) {
    return `a draft named "${sameName}" already exists; module names are case-insensitive on some filesystems`;
  }
  const bytes = Buffer.byteLength(code, 'utf8');
  const previous = existing === undefined ? 0 : Buffer.byteLength(existing, 'utf8');
  if (state.totalBytes - previous + bytes > MAX_DRAFT_BYTES) {
    return `drafts would exceed the ${MAX_DRAFT_BYTES}-byte limit`;
  }
  if (existing === undefined && state.drafts.size >= MAX_DRAFTS) {
    return `at most ${MAX_DRAFTS} drafts are kept per session`;
  }
  return undefined;
}

/**
 * Record one already-validated draft in the state.
 * @param state - fold state to mutate.
 * @param name - module name.
 * @param code - module source.
 */
function applyDraft(state: DraftFoldState, name: string, code: string): void {
  const existing = state.drafts.get(name);
  if (existing !== undefined) {
    state.totalBytes -= Buffer.byteLength(existing, 'utf8');
  } else {
    state.byLowercase.set(name.toLowerCase(), name);
  }
  state.drafts.set(name, code);
  state.totalBytes += Buffer.byteLength(code, 'utf8');
}
