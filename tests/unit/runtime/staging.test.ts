import { mkdir, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { materializeDrafts, stagingRoot, sweepStaging } from '../../../src/runtime/staging.js';
import { removeDir, temporaryDir } from '../../helpers.js';

describe('staging', () => {
  it('materializes drafts into a fresh directory and removes it on close', async () => {
    const root = await temporaryDir('cci-staging-');
    try {
      const drafts = new Map<string, string>([
        ['utils', 'B = 2'],
        ['lib', 'A = 1'],
      ]);
      const area = await materializeDrafts(root, 'session-123', drafts);
      expect(area.names).toEqual(['lib', 'utils']);
      expect(await readdir(area.dir)).toEqual(['lib.py', 'utils.py']);
      await area.close();
      await expect(stat(area.dir)).rejects.toThrow();
    } finally {
      await removeDir(root);
    }
  });

  it('uses an opaque directory prefix even for unusual session ids', async () => {
    const root = await temporaryDir('cci-staging-');
    try {
      const area = await materializeDrafts(root, '../../evil session', new Map());
      expect(area.dir).not.toContain('..');
      await area.close();
    } finally {
      await removeDir(root);
    }
  });

  it('sweeps only stale directories', async () => {
    const root = await temporaryDir('cci-staging-');
    try {
      const old = join(root, 'old');
      const fresh = join(root, 'fresh');
      await mkdir(old);
      await mkdir(fresh);
      await writeFile(join(old, 'lib.py'), 'A = 1');
      await utimes(old, new Date(0), new Date(0));
      const removed = await sweepStaging(root, 60_000, Date.now());
      expect(removed).toBe(1);
      expect(await readdir(root)).toEqual(['fresh']);
    } finally {
      await removeDir(root);
    }
  });

  it('exposes the harness cache location', () => {
    expect(stagingRoot()).toMatch(/dsh-chat-code-interpreter[\\/]staging$/u);
  });
});
