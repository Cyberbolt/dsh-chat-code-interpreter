import { describe, expect, it } from 'vitest';
import {
  createFoldState,
  foldEvent,
  parseSaveArguments,
  saveProblem,
} from '../../../src/drafts/drafts.js';
import { MAX_DRAFTS, MAX_DRAFT_BYTES } from '../../../src/core/limits.js';
import type { SessionEventView } from '../../../src/dsh/contracts.js';
import { FakeSession, toolCall, turnStart } from '../../helpers.js';

describe('parseSaveArguments', () => {
  it('reads a valid save', () => {
    expect(parseSaveArguments(JSON.stringify({ code: 'VALUE = 1', save_as: 'lib' }))).toEqual({
      name: 'lib',
      code: 'VALUE = 1',
    });
  });

  it('ignores malformed or invalid records', () => {
    expect(parseSaveArguments('not json')).toBeUndefined();
    expect(parseSaveArguments(JSON.stringify({ code: 'x' }))).toBeUndefined();
    expect(parseSaveArguments(JSON.stringify({ code: 'x', save_as: '../lib' }))).toBeUndefined();
    expect(parseSaveArguments(JSON.stringify({ code: '', save_as: 'lib' }))).toBeUndefined();
    expect(parseSaveArguments('[]')).toBeUndefined();
  });
});

describe('foldEvent', () => {
  it('records a saved module from a committed call', () => {
    const state = createFoldState();
    expect(
      foldEvent(state, toolCall(0, 'call-1', { code: 'VALUE = 1', save_as: 'lib' }), 'now'),
    ).toBe('applied');
    expect(state.drafts.get('lib')).toBe('VALUE = 1');
    expect(state.appliedThrough).toBe(0);
  });

  it('replaces a draft saved again under the same name', () => {
    const state = createFoldState();
    foldEvent(state, toolCall(0, 'call-1', { code: 'VALUE = 1', save_as: 'lib' }), 'now');
    foldEvent(state, toolCall(1, 'call-2', { code: 'VALUE = 2', save_as: 'lib' }), 'now');
    expect(state.drafts.get('lib')).toBe('VALUE = 2');
    expect(state.totalBytes).toBe('VALUE = 2'.length);
  });

  it('ignores other tools and calls without save_as', () => {
    const state = createFoldState();
    foldEvent(state, toolCall(0, 'call-1', { code: 'x', save_as: 'lib' }, 'bash'), 'now');
    foldEvent(state, toolCall(1, 'call-2', { code: 'x' }), 'now');
    expect(state.drafts.size).toBe(0);
    expect(state.appliedThrough).toBe(1);
  });

  it('stops at the current call instead of applying its save', () => {
    const state = createFoldState();
    foldEvent(state, toolCall(0, 'call-1', { code: 'x', save_as: 'lib' }), 'call-1');
    expect(state.drafts.size).toBe(0);
    expect(state.appliedThrough).toBe(-1);
  });

  it('stops on a gap instead of applying out of order', () => {
    const state = createFoldState();
    expect(foldEvent(state, toolCall(3, 'call-1', { code: 'x' }), 'now')).toBe('stop');
    expect(state.appliedThrough).toBe(-1);
  });

  it('advances through unrelated events', () => {
    const state = createFoldState();
    expect(foldEvent(state, turnStart(0), 'now')).toBe('applied');
    expect(state.appliedThrough).toBe(0);
  });

  it('rejects a case-only name collision deterministically', () => {
    const state = createFoldState();
    foldEvent(state, toolCall(0, 'call-1', { code: 'A = 1', save_as: 'Lib' }), 'now');
    foldEvent(state, toolCall(1, 'call-2', { code: 'A = 2', save_as: 'lib' }), 'now');
    expect(state.drafts.get('Lib')).toBe('A = 1');
    expect(state.drafts.has('lib')).toBe(false);
  });

  it('enforces the draft count and byte limits', () => {
    const state = createFoldState();
    for (let index = 0; index < MAX_DRAFTS; index += 1) {
      expect(saveProblem(state, `lib${index}`, 'x')).toBeUndefined();
      foldEvent(
        state,
        toolCall(index, `call-${index}`, { code: 'x', save_as: `lib${index}` }),
        'now',
      );
    }
    expect(saveProblem(state, 'extra', 'x')).toMatch(/at most/u);
    expect(saveProblem(state, 'lib0', 'x'.repeat(MAX_DRAFT_BYTES + 1))).toMatch(/byte limit/u);
  });

  it('skips a tool/call payload that no longer has the folded shape', () => {
    const state = createFoldState();
    const event: SessionEventView = {
      type: 'tool/call',
      seq: 0,
      data: { name: 'run_python', arguments: { code: 'x', save_as: 'lib' } },
    };
    expect(foldEvent(state, event, 'now')).toBe('applied');
    expect(state.drafts.size).toBe(0);
    expect(state.appliedThrough).toBe(0);
  });
});

describe('DraftStore feed', () => {
  it('exposes earlier saves to the next call and excludes the current one', async () => {
    const { DraftStore } = await import('../../../src/drafts/session-drafts.js');
    const store = new DraftStore();
    const session = new FakeSession();
    session.push(toolCall(0, 'call-1', { code: 'VALUE = 1', save_as: 'lib' }));
    const current = await store.draftsFor(session, 'call-1');
    expect([...current.drafts]).toEqual([]);

    session.push(toolCall(1, 'call-2', { code: 'VALUE = 1', save_as: 'lib' }));
    const next = await store.draftsFor(session, 'call-2');
    expect(next.drafts.get('lib')).toBe('VALUE = 1');
  });

  it('refolds when the log became shorter than the cached cursor', async () => {
    const { DraftStore } = await import('../../../src/drafts/session-drafts.js');
    const store = new DraftStore();
    const session = new FakeSession();
    session.push(toolCall(0, 'call-1', { code: 'VALUE = 1', save_as: 'lib' }));
    session.push(toolCall(1, 'call-2', { code: 'VALUE = 2', save_as: 'utils' }));
    await store.draftsFor(session, 'call-3');
    session.events.length = 1;
    const refolded = await store.draftsFor(session, 'call-4');
    expect(refolded.drafts.has('lib')).toBe(true);
    expect(refolded.drafts.has('utils')).toBe(false);
  });

  it('warns once per session about an unreadable interpreter call', async () => {
    const { DraftStore } = await import('../../../src/drafts/session-drafts.js');
    const warnings: string[] = [];
    const store = new DraftStore({ warn: (message: string) => warnings.push(message) });
    const session = new FakeSession();
    const unreadable: SessionEventView = {
      type: 'tool/call',
      seq: 0,
      data: { name: 'run_python', arguments: { code: 'x', save_as: 'lib' } },
    };
    session.push(unreadable, { ...unreadable, seq: 1 });
    await store.draftsFor(session, 'now');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/tool\/call/u);
  });
});
