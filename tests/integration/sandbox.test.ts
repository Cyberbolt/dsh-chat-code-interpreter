import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import type { SandboxFeedOutcome } from '../../src/core/contracts.js';
import { MontySandbox } from '../../src/sandbox/sandbox.js';
import { FileSnapshotStore } from '../../src/sandbox/snapshots.js';

let sandbox: MontySandbox;
let workspace: string;
let snapshotDir: string;

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'cci-sandbox-'));
  snapshotDir = await mkdtemp(join(tmpdir(), 'cci-sandbox-snapshots-'));
  sandbox = new MontySandbox({ snapshots: new FileSnapshotStore({ root: snapshotDir }) });
});

afterAll(async () => {
  await sandbox.dispose();
  await rm(workspace, { recursive: true, force: true });
  await rm(snapshotDir, { recursive: true, force: true });
});

interface FeedOptions {
  readonly reset?: boolean;
  readonly staging?: string;
}

interface FeedResult {
  readonly outcome: SandboxFeedOutcome;
  readonly prints: string[];
}

async function feedOn(
  box: MontySandbox,
  stagingDir: string,
  sessionId: string,
  code: string,
  options: FeedOptions = {},
): Promise<FeedResult> {
  const prints: string[] = [];
  const outcome = await box.feed({
    sessionId,
    code,
    stagingDir,
    reset: options.reset ?? false,
    signal: new AbortController().signal,
    onPrint: (_stream, text) => prints.push(text),
  });
  return { outcome, prints };
}

async function valueOn(
  box: MontySandbox,
  stagingDir: string,
  sessionId: string,
  code: string,
  options: FeedOptions = {},
): Promise<unknown> {
  const { outcome } = await feedOn(box, stagingDir, sessionId, code, options);
  if (outcome.kind !== 'ok') throw new Error(`expected a value, got ${outcome.errorType}`);
  return outcome.value;
}

async function feed(
  sessionId: string,
  code: string,
  options: FeedOptions = {},
): Promise<FeedResult> {
  return await feedOn(sandbox, options.staging ?? workspace, sessionId, code, options);
}

async function okValue(
  sessionId: string,
  code: string,
  options: FeedOptions = {},
): Promise<unknown> {
  return await valueOn(sandbox, options.staging ?? workspace, sessionId, code, options);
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
    const limited = new MontySandbox({
      feedLimitSecs: 1,
      maxProcesses: 1,
      snapshots: new FileSnapshotStore({ root: snapshotDir }),
    });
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

describe('hibernation', () => {
  let root: string;
  let scratch: string;
  let store: FileSnapshotStore;
  let box: MontySandbox;
  let warnings: string[];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'cci-hibernate-'));
    scratch = await mkdtemp(join(tmpdir(), 'cci-hibernate-work-'));
    store = new FileSnapshotStore({ root });
    warnings = [];
    box = new MontySandbox({
      snapshots: store,
      maxLiveSessions: 1,
      maxProcesses: 2,
      logger: { warn: (message) => warnings.push(message) },
    });
  });

  afterEach(async () => {
    await box.dispose();
    await rm(root, { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
  });

  it('restores variables after a capacity eviction', async () => {
    expect(await valueOn(box, scratch, 'a', 'def double(n):\n    return n * 2\nx = 21\nx')).toBe(
      21,
    );
    expect(await valueOn(box, scratch, 'b', 'y = 1\ny')).toBe(1);

    const outcome = await feedOn(box, scratch, 'a', 'double(x)');
    expect(outcome.outcome).toMatchObject({ kind: 'ok', value: 42, fresh: false, restored: true });
    expect(warnings.some((message) => message.includes('hibernated'))).toBe(true);
  });

  it('starts fresh after an explicit reset instead of restoring', async () => {
    await valueOn(box, scratch, 'a', 'x = 21');
    await valueOn(box, scratch, 'b', 'y = 1');

    const outcome = await feedOn(box, scratch, 'a', 'x', { reset: true });
    expect(outcome.outcome).toMatchObject({
      kind: 'python-error',
      errorType: 'NameError',
      restored: false,
    });
    expect(await store.read('a')).toEqual({ kind: 'none' });
  });

  it('falls back to a fresh interpreter when the snapshot is corrupt', async () => {
    await valueOn(box, scratch, 'a', 'x = 21');
    await valueOn(box, scratch, 'b', 'y = 1');
    const name = (await readdir(root))[0];
    if (name === undefined) throw new Error('expected a hibernation snapshot');
    const path = join(root, name);
    const file = await readFile(path);
    const last = file.length - 1;
    file[last] = (file[last] ?? 0) ^ 0xff;
    await writeFile(path, file);

    const outcome = await feedOn(box, scratch, 'a', '2 + 2');
    expect(outcome.outcome).toMatchObject({ kind: 'ok', value: 4, fresh: true, restored: false });
  });

  it('drops a state larger than the per-session snapshot limit', async () => {
    const limitedRoot = await mkdtemp(join(tmpdir(), 'cci-hibernate-tiny-'));
    const limited = new MontySandbox({
      snapshots: new FileSnapshotStore({ root: limitedRoot, maxBytes: 200_000 }),
      maxLiveSessions: 1,
      maxProcesses: 2,
      logger: { warn: (message) => warnings.push(message) },
    });
    try {
      const stored = await feedOn(limited, scratch, 'large', "blob = 'a' * 300_000\nlen(blob)");
      expect(stored.outcome).toMatchObject({ kind: 'ok', value: 300_000 });
      await valueOn(limited, scratch, 'small', '1 + 1');

      const outcome = await feedOn(limited, scratch, 'large', 'blob');
      expect(outcome.outcome).toMatchObject({
        kind: 'python-error',
        errorType: 'NameError',
        fresh: true,
        restored: false,
      });
      expect(warnings.some((message) => message.includes('could not hibernate'))).toBe(true);
    } finally {
      await limited.dispose();
      await rm(limitedRoot, { recursive: true, force: true });
    }
  });

  it('removes its snapshots when the plugin tears down', async () => {
    await valueOn(box, scratch, 'a', 'x = 21');
    await valueOn(box, scratch, 'b', 'y = 1');
    expect((await readdir(root)).length).toBeGreaterThan(0);

    await box.dispose();
    expect(await readdir(root)).toEqual([]);
  });

  it('keeps variables under the default four-warm-interpreter policy', async () => {
    const defaultRoot = await mkdtemp(join(tmpdir(), 'cci-hibernate-default-'));
    const defaultScratch = await mkdtemp(join(tmpdir(), 'cci-hibernate-default-work-'));
    const standard = new MontySandbox({ snapshots: new FileSnapshotStore({ root: defaultRoot }) });
    try {
      for (let index = 1; index <= 6; index += 1) {
        expect(
          await valueOn(
            standard,
            defaultScratch,
            `chat-${index}`,
            `v${index} = ${index}\nv${index}`,
          ),
        ).toBe(index);
      }
      const first = await feedOn(standard, defaultScratch, 'chat-1', 'v1');
      expect(first.outcome).toMatchObject({ kind: 'ok', value: 1, restored: true, fresh: false });
      const second = await feedOn(standard, defaultScratch, 'chat-2', 'v2');
      expect(second.outcome).toMatchObject({ kind: 'ok', value: 2, restored: true, fresh: false });
    } finally {
      await standard.dispose();
      await rm(defaultRoot, { recursive: true, force: true });
      await rm(defaultScratch, { recursive: true, force: true });
    }
  });

  it('reports a snapshot dropped by the cache total quota', async () => {
    const quotaRoot = await mkdtemp(join(tmpdir(), 'cci-hibernate-quota-'));
    const quota = new MontySandbox({
      snapshots: new FileSnapshotStore({ root: quotaRoot, maxTotalBytes: 2_000 }),
      maxLiveSessions: 1,
      maxProcesses: 2,
      logger: { warn: (message) => warnings.push(message) },
    });
    try {
      expect(await valueOn(quota, scratch, 'a', "x = 'a' * 5000\nlen(x)")).toBe(5_000);
      await valueOn(quota, scratch, 'b', 'y = 1');
      await valueOn(quota, scratch, 'c', 'z = 2');

      const outcome = await feedOn(quota, scratch, 'a', 'x');
      expect(outcome.outcome).toMatchObject({
        kind: 'python-error',
        errorType: 'NameError',
        fresh: true,
        restored: false,
      });
      expect(warnings.some((message) => message.includes('disappeared'))).toBe(true);
    } finally {
      await quota.dispose();
      await rm(quotaRoot, { recursive: true, force: true });
    }
  });
});
