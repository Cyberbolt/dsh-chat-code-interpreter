import { readdir } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InterpreterRuntime } from '../../../src/runtime/runtime.js';
import { DraftStore } from '../../../src/drafts/session-drafts.js';
import type { RunPythonArgs } from '../../../src/core/contracts.js';
import { FakeSandbox, FakeSession, removeDir, temporaryDir, toolCall } from '../../helpers.js';

let root: string;
let sandbox: FakeSandbox;
let session: FakeSession;
let runtime: InterpreterRuntime;
let callIndex: number;

beforeEach(async () => {
  root = await temporaryDir('cci-runtime-');
  sandbox = new FakeSandbox();
  session = new FakeSession();
  runtime = new InterpreterRuntime({
    sandbox,
    drafts: new DraftStore(),
    stagingRoot: root,
  });
  callIndex = 0;
});

afterEach(async () => {
  await runtime.dispose();
  await removeDir(root);
});

/**
 * Append the call event DSH would commit before executing, then run.
 * @param args - validated arguments.
 * @returns the canonical result.
 */
async function run(args: RunPythonArgs, signal = new AbortController().signal) {
  const callId = `call-${callIndex}`;
  session.push(
    toolCall(callIndex, callId, {
      code: args.code,
      ...(args.saveAs === undefined ? {} : { save_as: args.saveAs }),
      ...(args.reset === undefined ? {} : { reset: args.reset }),
    }),
  );
  callIndex += 1;
  return await runtime.run({ args, session, callId, signal });
}

describe('InterpreterRuntime', () => {
  it('hides the current save from this run and exposes it to the next', async () => {
    const first = await run({ code: 'VALUE = 1', saveAs: 'lib' });
    expect(first.drafts).toEqual([]);
    expect(first.saved).toBe('lib');
    expect(sandbox.staged[0]?.size).toBe(0);

    const second = await run({ code: 'import lib\nlib.VALUE' });
    expect(second.drafts).toEqual(['lib']);
    expect(sandbox.staged[1]?.get('lib.py')).toBe('VALUE = 1');
  });

  it('removes its staging directory after every run', async () => {
    await run({ code: 'VALUE = 1', saveAs: 'lib' });
    expect(await readdir(root)).toEqual([]);
    await run({ code: '1 + 1' });
    expect(await readdir(root)).toEqual([]);
  });

  it('captures prints and forwards the sandbox outcome', async () => {
    sandbox.outcome = { kind: 'ok', value: 2, fresh: false, restored: false };
    sandbox.prints = [{ stream: 'stdout', text: 'hello\n' }];
    const output = await run({ code: 'print("hello")\n1 + 1' });
    expect(output.stdout).toBe('hello\n');
    expect(output.value).toBe('2');
    expect(output.ok).toBe(true);
  });

  it('passes reset through and reports a fresh session', async () => {
    sandbox.outcome = { kind: 'ok', value: null, fresh: true, restored: false };
    const output = await run({ code: '1', reset: true });
    expect(output.reset).toBe(true);
    expect(output.fresh).toBe(true);
    expect(sandbox.feeds[0]?.reset).toBe(true);
  });

  it('forwards a restored hibernation through the result', async () => {
    sandbox.outcome = { kind: 'ok', value: 42, fresh: false, restored: true };
    const output = await run({ code: 'x' });
    expect(output.restored).toBe(true);
    expect(output.fresh).toBe(false);
  });

  it('sweeps staging and hibernation snapshots on activation', async () => {
    await runtime.sweepCaches();
    expect(sandbox.sweptSnapshots).toBe(1);
  });

  it('rejects a save beyond the draft count before feeding the sandbox', async () => {
    for (let index = 0; index < 32; index += 1) {
      await run({ code: 'x = 1', saveAs: `lib${index}` });
    }
    await expect(run({ code: 'x = 1', saveAs: 'extra' })).rejects.toThrow(/at most/u);
    expect(sandbox.feeds).toHaveLength(32);
  });

  it('rejects a case-only name collision before feeding the sandbox', async () => {
    await run({ code: 'A = 1', saveAs: 'Lib' });
    await expect(run({ code: 'A = 2', saveAs: 'lib' })).rejects.toThrow(/case-insensitive/u);
  });

  it('rejects an aborted call immediately', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(run({ code: '1' }, controller.signal)).rejects.toThrow();
    expect(sandbox.feeds).toHaveLength(0);
  });
});
