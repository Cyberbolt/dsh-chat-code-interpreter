import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SandboxFeedOutcome } from '../../src/contracts.js';
import { MontySandbox } from '../../src/sandbox.js';

let sandbox: MontySandbox;
let workspace: string;

beforeAll(async () => {
  sandbox = new MontySandbox();
  workspace = await mkdtemp(join(tmpdir(), 'cci-sandbox-'));
});

afterAll(async () => {
  await sandbox.dispose();
  await rm(workspace, { recursive: true, force: true });
});

interface FeedOptions {
  readonly reset?: boolean;
  readonly staging?: string;
}

async function feed(
  sessionId: string,
  code: string,
  options: FeedOptions = {},
): Promise<{ outcome: SandboxFeedOutcome; prints: string[] }> {
  const prints: string[] = [];
  const outcome = await sandbox.feed({
    sessionId,
    code,
    stagingDir: options.staging ?? workspace,
    reset: options.reset ?? false,
    signal: new AbortController().signal,
    onPrint: (_stream, text) => prints.push(text),
  });
  return { outcome, prints };
}

async function okValue(
  sessionId: string,
  code: string,
  options: FeedOptions = {},
): Promise<unknown> {
  const { outcome } = await feed(sessionId, code, options);
  if (outcome.kind !== 'ok') throw new Error(`expected a value, got ${outcome.errorType}`);
  return outcome.value;
}

describe('MontySandbox', () => {
  it('returns the trailing expression value', async () => {
    expect(await okValue('value', '1 + 1')).toBe(2);
  });

  it('keeps globals across feeds', async () => {
    const sessionId = 'state';
    await okValue(sessionId, 'x = 21');
    expect(await okValue(sessionId, 'x * 2')).toBe(42);
  });

  it('converts Python types to their Monty JavaScript shapes', async () => {
    const value = await okValue('types', "({'a': 1}, {1, 2}, (1, 'b'), 2**80, b'abc', 'text')");
    if (!Array.isArray(value)) throw new Error('expected an array');
    expect(value[0]).toBeInstanceOf(Map);
    expect(value[1]).toBeInstanceOf(Set);
    expect(Array.isArray(value[2])).toBe(true);
    expect(typeof value[3]).toBe('bigint');
    expect(Buffer.isBuffer(value[4])).toBe(true);
    expect(value[5]).toBe('text');
  });

  it('captures print output', async () => {
    const { outcome, prints } = await feed('prints', "print('hello')\n7");
    expect(outcome).toMatchObject({ kind: 'ok', value: 7 });
    expect(prints.join('')).toBe('hello\n');
  });

  it('imports a module from the mounted scratch directory', async () => {
    await writeFile(join(workspace, 'lib.py'), 'def double(x):\n    return x * 2\n');
    expect(await okValue('imports', 'import lib\nlib.double(21)')).toBe(42);
  });

  it('keeps direct writes for one feed only', async () => {
    expect(
      await okValue(
        'overlay',
        "open('/work/note.txt', 'w').write('hi')\nopen('/work/note.txt').read()",
      ),
    ).toBe('hi');
    expect(existsSync(join(workspace, 'note.txt'))).toBe(false);
    const missing = await feed('overlay', "open('/work/note.txt').read()");
    expect(missing.outcome.kind).toBe('python-error');
  });

  it('imports a module once per session until reset', async () => {
    await writeFile(join(workspace, 'maths.py'), 'def scale(x):\n    return x * 2\n');
    expect(await okValue('cache', 'import maths\nmaths.scale(21)')).toBe(42);
    await writeFile(join(workspace, 'maths.py'), 'def scale(x):\n    return x * 3\n');
    expect(await okValue('cache', 'import maths\nmaths.scale(21)')).toBe(42);
    expect(await okValue('cache', 'import maths\nmaths.scale(21)', { reset: true })).toBe(63);
  });

  it('returns Python exceptions as failures and keeps the session', async () => {
    const failure = await feed('errors', '1 / 0');
    expect(failure.outcome).toMatchObject({ kind: 'python-error', errorType: 'ZeroDivisionError' });
    expect(await okValue('errors', '2 + 2')).toBe(4);
  });

  it('maps missing modules and denied paths to prescriptions', async () => {
    const module = await feed('errors', 'import pandas');
    if (module.outcome.kind !== 'python-error') throw new Error('expected a Python failure');
    expect(module.outcome.errorType).toBe('ModuleNotFoundError');
    expect(module.outcome.hint).toContain('limitations');

    const denied = await feed('errors', "open('/etc/passwd').read()");
    if (denied.outcome.kind !== 'python-error') throw new Error('expected a Python failure');
    expect(denied.outcome.errorType).toBe('PermissionError');
    expect(denied.outcome.hint).toContain('/work');
  });

  it('enforces the feed time limit without losing variables', async () => {
    const limited = new MontySandbox({ feedLimitSecs: 1, maxProcesses: 1 });
    try {
      const print: string[] = [];
      const run = async (code: string) =>
        await limited.feed({
          sessionId: 'timeout',
          code,
          stagingDir: workspace,
          reset: false,
          signal: new AbortController().signal,
          onPrint: (_stream, text) => print.push(text),
        });
      expect(await run('x = 5')).toMatchObject({ kind: 'ok' });
      const timeout = await run('while True:\n    pass');
      expect(timeout).toMatchObject({ kind: 'python-error', errorType: 'TimeoutError' });
      const after = await run('x * 3');
      expect(after).toMatchObject({ kind: 'ok', value: 15 });
    } finally {
      await limited.dispose();
    }
  });

  it('reports memory exhaustion and keeps the session', async () => {
    const memory = await feed('memory', '[0] * 100_000_000');
    expect(memory.outcome).toMatchObject({ kind: 'python-error', errorType: 'MemoryError' });
    expect(await okValue('memory', '2 + 2')).toBe(4);
  });

  it('rejects feeds after disposal', async () => {
    const disposable = new MontySandbox({ maxProcesses: 1 });
    await disposable.dispose();
    await expect(
      disposable.feed({
        sessionId: 'disposed',
        code: '1',
        stagingDir: workspace,
        reset: false,
        signal: new AbortController().signal,
        onPrint: () => {},
      }),
    ).rejects.toThrow(/shutting down/u);
  });
});
