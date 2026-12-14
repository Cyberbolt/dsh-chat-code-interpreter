/**
 * Per-session draft index with an incremental fold cursor over the committed
 * session log.
 * @module dsh-chat-code-interpreter/session-drafts
 */

import type { EventSource } from '../core/contracts.js';
import { createFoldState, foldEvent, type DraftFoldState } from './drafts.js';

/** Keeps one fold state per live DSH session and advances it on demand. */
export class DraftStore {
  readonly #states = new Map<string, DraftFoldState>();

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
  }

  /** Forget every session's fold state. */
  clear(): void {
    this.#states.clear();
  }
}
