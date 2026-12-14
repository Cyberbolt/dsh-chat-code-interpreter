import { readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileSnapshotStore, SNAPSHOT_FORMAT } from '../../../src/sandbox/snapshots.js';
import { removeDir, temporaryDir } from '../../helpers.js';

const STATE = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);

let root: string;
let store: FileSnapshotStore;

beforeEach(async () => {
  root = await temporaryDir('cci-snapshots-');
  store = new FileSnapshotStore({ root });
});

afterEach(async () => {
  await removeDir(root);
});

async function entries(): Promise<string[]> {
  try {
    return (await readdir(root)).sort();
  } catch {
    return [];
  }
}

async function onlyFile(): Promise<string> {
  const names = await entries();
  const name = names[0];
  if (name === undefined) throw new Error('expected one snapshot file');
  return join(root, name);
}

async function rewrite(path: string, transform: (file: Buffer) => Buffer): Promise<void> {
  await writeFile(path, transform(await readFile(path)));
}

describe('FileSnapshotStore', () => {
  it('round-trips a state through an atomically written file', async () => {
    await store.write('session-a', STATE);
    const read = await store.read('session-a');
    if (read.kind !== 'state') throw new Error(`expected state, got ${read.kind}`);
    expect(Buffer.from(read.bytes)).toEqual(Buffer.from(STATE));

    const path = await onlyFile();
    expect((await stat(path)).mode & 0o077).toBe(0);
    const directory = (await stat(root)).mode;
    expect(directory & 0o077).toBe(0);
  });

  it('reports a missing snapshot without creating anything', async () => {
    expect(await store.read('absent')).toEqual({ kind: 'none' });
    expect(await entries()).toEqual([]);
  });

  it('deletes one session snapshot', async () => {
    await store.write('session-a', STATE);
    await store.delete('session-a');
    expect(await store.read('session-a')).toEqual({ kind: 'none' });
  });

  it('rejects a state larger than the per-session limit', async () => {
    const limited = new FileSnapshotStore({ root, maxBytes: 4 });
    await expect(limited.write('session-a', new Uint8Array(5))).rejects.toThrow(/limit/u);
    expect(await entries()).toEqual([]);
  });

  it('rejects a corrupted payload and removes the file', async () => {
    await store.write('session-a', STATE);
    const path = await onlyFile();
    await rewrite(path, (file) => {
      const copy = Buffer.from(file);
      const last = copy.length - 1;
      copy[last] = (copy[last] ?? 0) ^ 0xff;
      return copy;
    });
    const read = await store.read('session-a');
    if (read.kind !== 'unusable') throw new Error(`expected unusable, got ${read.kind}`);
    expect(read.reason).toContain('checksum');
    expect(await entries()).toEqual([]);
  });

  it('rejects a file without a snapshot header', async () => {
    await store.write('session-a', STATE);
    const path = await onlyFile();
    await writeFile(path, 'not a snapshot');
    const read = await store.read('session-a');
    if (read.kind !== 'unusable') throw new Error(`expected unusable, got ${read.kind}`);
    expect(read.reason).toContain('header');
    expect(await entries()).toEqual([]);
  });

  it('rejects an unsupported container format', async () => {
    await store.write('session-a', STATE);
    const path = await onlyFile();
    await rewrite(path, (file) => {
      const newline = file.indexOf(0x0a);
      const header = JSON.parse(file.subarray(0, newline).toString('utf8')) as Record<
        string,
        unknown
      >;
      header['format'] = SNAPSHOT_FORMAT + 1;
      return Buffer.concat([
        Buffer.from(`${JSON.stringify(header)}\n`, 'utf8'),
        file.subarray(newline + 1),
      ]);
    });
    const read = await store.read('session-a');
    if (read.kind !== 'unusable') throw new Error(`expected unusable, got ${read.kind}`);
    expect(read.reason).toContain('format');
  });

  it('rejects an expired snapshot', async () => {
    let now = 1_000;
    const expiring = new FileSnapshotStore({ root, ttlMs: 500, now: () => now });
    await expiring.write('session-a', STATE);
    now = 1_501;
    const read = await expiring.read('session-a');
    if (read.kind !== 'unusable') throw new Error(`expected unusable, got ${read.kind}`);
    expect(read.reason).toContain('expired');
    expect(await entries()).toEqual([]);
  });

  it('rejects a snapshot written by another Harness process', async () => {
    await store.write('session-a', STATE);
    const other = new FileSnapshotStore({ root });
    const read = await other.read('session-a');
    if (read.kind !== 'unusable') throw new Error(`expected unusable, got ${read.kind}`);
    expect(read.reason).toContain('another Harness process');
    expect(await entries()).toEqual([]);
  });

  it('keeps the cache root under its total byte cap', async () => {
    const bounded = new FileSnapshotStore({ root, maxTotalBytes: 400 });
    await bounded.write('session-a', new Uint8Array(120));
    const first = await onlyFile();
    const past = new Date(1_000);
    await utimes(first, past, past);
    await bounded.write('session-b', new Uint8Array(120));

    expect(await bounded.read('session-a')).toEqual({ kind: 'none' });
    const read = await bounded.read('session-b');
    expect(read.kind).toBe('state');
  });

  it('sweeps expired snapshots and abandoned temporary files, keeping fresh ones', async () => {
    const sweeping = new FileSnapshotStore({ root, ttlMs: 1_000 });
    await sweeping.write('session-a', STATE);
    const old = await onlyFile();
    const expired = new Date(Date.now() - 2_000);
    await utimes(old, expired, expired);

    const temporary = join(root, 'abandoned.snap.tmp-dead');
    await writeFile(temporary, 'partial');
    const abandoned = new Date(Date.now() - 7_200_000);
    await utimes(temporary, abandoned, abandoned);

    await sweeping.write('session-b', STATE);
    expect(await entries()).toHaveLength(3);

    expect(await sweeping.sweep(Date.now())).toBe(2);
    const remaining = await entries();
    expect(remaining).toHaveLength(1);
    expect(await sweeping.read('session-b')).toMatchObject({ kind: 'state' });
  });

  it('hashes the session identity instead of using it as a path', async () => {
    await store.write('../../escape', STATE);
    expect(await entries()).toHaveLength(1);
    const read = await store.read('../../escape');
    expect(read.kind).toBe('state');
  });
});
