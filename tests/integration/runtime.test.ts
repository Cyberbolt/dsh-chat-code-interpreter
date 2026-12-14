import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunPythonArgs } from '../../src/core/contracts.js';
import { renderRunOutput } from '../../src/tool/render.js';
import { InterpreterRuntime } from '../../src/runtime/runtime.js';
import { MontySandbox } from '../../src/sandbox/sandbox.js';
import { DraftStore } from '../../src/drafts/session-drafts.js';
import { FileSnapshotStore } from '../../src/sandbox/snapshots.js';
import { FakeSession, toolCall } from '../helpers.js';

let sandbox: MontySandbox;
let root: string;
let snapshotDir: string;
let runtime: InterpreterRuntime;
let session: FakeSession;
let callIndex: number;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'cci-e2e-'));
  snapshotDir = await mkdtemp(join(tmpdir(), 'cci-e2e-snapshots-'));
  sandbox = new MontySandbox({
    maxProcesses: 2,
    snapshots: new FileSnapshotStore({ root: snapshotDir }),
  });
  runtime = new InterpreterRuntime({
    sandbox,
    drafts: new DraftStore(),
    stagingRoot: root,
  });
  session = new FakeSession('session-e2e');
  callIndex = 0;
});

afterAll(async () => {
  await runtime.dispose();
  await rm(root, { recursive: true, force: true });
  await rm(snapshotDir, { recursive: true, force: true });
});

async function run(args: RunPythonArgs, target = session, signal = new AbortController().signal) {
  const callId = `call-${callIndex}`;
  callIndex += 1;
  target.push(
    toolCall(target.events.length, callId, {
      code: args.code,
      ...(args.saveAs === undefined ? {} : { save_as: args.saveAs }),
      ...(args.reset === undefined ? {} : { reset: args.reset }),
    }),
  );
  return await runtime.run({ args, session: target, callId, signal });
}

describe('interpreter end to end', () => {
  it('persists variables across calls', async () => {
    expect((await run({ code: 'x = 21' })).ok).toBe(true);
    const output = await run({ code: 'x * 2' });
    expect(output.value).toBe('42');
    expect(output.drafts).toEqual([]);
  });

  it('records a draft and imports it on the next call', async () => {
    const saved = await run({ code: 'VALUE = 41', saveAs: 'lib' });
    expect(saved.saved).toBe('lib');
    const imported = await run({ code: 'import lib\nlib.VALUE' });
    expect(imported.value).toBe('41');
    expect(imported.drafts).toEqual(['lib']);
  });

  it('keeps the old imported version until reset', async () => {
    await run({ code: 'VALUE = 42', saveAs: 'lib' });
    expect((await run({ code: 'import lib\nlib.VALUE' })).value).toBe('41');
    const reset = await run({ code: 'import lib\nlib.VALUE', reset: true });
    expect(reset.value).toBe('42');
    expect(reset.reset).toBe(true);
  });

  it('inherits drafts from a forked session log prefix', async () => {
    const fork = new FakeSession('session-fork');
    fork.push(...session.events.slice(0, 5));
    const output = await run({ code: 'import lib\nlib.VALUE' }, fork);
    expect(output.drafts).toEqual(['lib']);
    expect(output.value).toBe('42');
  });

  it('renders Python failures without failing the tool call', async () => {
    const output = await run({ code: '1 / 0' });
    expect(output.ok).toBe(false);
    expect(output.error_type).toBe('ZeroDivisionError');
    expect(output.traceback).toContain('ZeroDivisionError');
  });

  it('hibernates and restores a session when capacity forces it out', async () => {
    const hibernationDir = await mkdtemp(join(tmpdir(), 'cci-e2e-hibernate-'));
    const staging = await mkdtemp(join(tmpdir(), 'cci-e2e-staging-'));
    const sandboxed = new MontySandbox({
      maxProcesses: 2,
      maxLiveSessions: 1,
      snapshots: new FileSnapshotStore({ root: hibernationDir }),
    });
    const localRuntime = new InterpreterRuntime({
      sandbox: sandboxed,
      drafts: new DraftStore(),
      stagingRoot: staging,
    });
    const first = new FakeSession('session-hibernate-a');
    const second = new FakeSession('session-hibernate-b');
    const runOn = async (target: FakeSession, args: RunPythonArgs) => {
      const callId = `call-${target.events.length}`;
      target.push(
        toolCall(target.events.length, callId, {
          code: args.code,
          ...(args.saveAs === undefined ? {} : { save_as: args.saveAs }),
          ...(args.reset === undefined ? {} : { reset: args.reset }),
        }),
      );
      return await localRuntime.run({
        args,
        session: target,
        callId,
        signal: new AbortController().signal,
      });
    };
    try {
      expect((await runOn(first, { code: 'x = 21', saveAs: 'lib' })).saved).toBe('lib');
      expect((await runOn(second, { code: 'y = 1' })).ok).toBe(true);

      const restored = await runOn(first, { code: 'import lib\nx * 2' });
      expect(restored.value).toBe('42');
      expect(restored.restored).toBe(true);
      expect(restored.fresh).toBe(false);
      expect(restored.drafts).toEqual(['lib']);
      const text = renderRunOutput(restored)[0]?.text ?? '';
      expect(text).toContain('restored from hibernation');
    } finally {
      await localRuntime.dispose();
      await rm(hibernationDir, { recursive: true, force: true });
      await rm(staging, { recursive: true, force: true });
    }
  });
});
