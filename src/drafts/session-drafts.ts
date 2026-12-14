/**
 * Per-session draft index with an incremental fold cursor over the committed
 * session log.
 * @module dsh-chat-code-interpreter/session-drafts
 */

import type { EventSource } from '../core/contracts.js';
import { isToolCallData } from '../dsh/contracts.js';
import type { LoggerLike, SessionEventView } from '../dsh/contracts.js';
import { RUN_PYTHON } from '../core/limits.js';
import { createFoldState, foldEvent, type DraftFoldState } from './drafts.js';

/** Keeps one fold state per live DSH session and advances it on demand. */
export class DraftStore {
  readonly #states = new Map<string, DraftFoldState>();
  readonly #warned = new Set<string>();
  readonly #logger: LoggerLike | undefined;

  /**
   * @param logger - optional sink for one compatibility warning per session.
   */
  constructor(logger?: LoggerLike) {
    this.#logger = logger;
  }

  /**
   * Fold the committed log up to (excluding) the call being executed now.
   *
   * The cache is reused only while the log still covers it: a repaired or
   * truncated log ends before the cursor, and then the state is rebuilt from
   * sequence number zero.
   * @param session - live session whose log is folded.
   * @param currentCallId - call being executed now.
   * @returns the fold state covering every earlier call of this session.
   */
  async draftsFor(session: EventSource, currentCallId: string): Promise<DraftFoldState> {
    let state = this.#states.get(session.id);
    if (state === undefined || state.appliedThrough >= session.seq) {
      state = createFoldState();
      this.#states.set(session.id, state);
    }
    const events = await session.readEvents(state.appliedThrough + 1);
    for (const event of events) {
      this.#warnAboutUnreadable(event, session.id);
      if (foldEvent(state, event, currentCallId) === 'stop') break;
    }
    return state;
  }

  /**
   * Forget one session's fold state.
   * @param sessionId - DSH session identity.
   */
  release(sessionId: string): void {
    this.#states.delete(sessionId);
    this.#warned.delete(sessionId);
  }

  /** Forget every session's fold state. */
  clear(): void {
    this.#states.clear();
    this.#warned.clear();
  }

  /**
   * Warn once per session when a committed interpreter call no longer has the
   * shape the fold reads, which is what a renamed event payload looks like.
   * @param event - committed event about to be folded.
   * @param sessionId - session owning the event.
   */
  #warnAboutUnreadable(event: SessionEventView, sessionId: string): void {
    if (this.#warned.has(sessionId) || event.type !== 'tool/call') return;
    const data = event.data;
    if (typeof data !== 'object' || data === null) return;
    if ((data as { name?: unknown }).name !== RUN_PYTHON || isToolCallData(data)) return;
    this.#warned.add(sessionId);
    this.#logger?.warn(
      'chat-code-interpreter: a run_python tool/call event no longer has the shape this plugin reads; saved modules (save_as) may stop persisting until dsh-chat-code-interpreter is updated',
    );
  }
}
