/**
 * Per-feed scratch directories holding the session's draft modules.
 *
 * A staging directory is a derived cache: the source of truth is the session
 * log, so the directory is created before a feed and removed afterwards. A
 * crashed process can leave one behind; `sweepStaging` removes stale ones when
 * the plugin activates.
 * @module dsh-chat-code-interpreter/staging
 */

import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dshPath } from '@deepseek-ai/dsh-home-paths';
import { PLUGIN_SLUG } from '../core/limits.js';

/**
 * The cache root for interpreter staging directories.
 * @returns an absolute path under the harness cache category.
 */
export function stagingRoot(): string {
  return dshPath('cache', PLUGIN_SLUG, 'staging');
}

/** One materialized staging directory. */
export interface StagingArea {
  /** Absolute host directory mounted at `/work`. */
  readonly dir: string;
  /** Module names written, in sorted order. */
  readonly names: readonly string[];
  /** Remove the directory and everything in it. */
  close(): Promise<void>;
}

/**
 * Write the session's drafts into a fresh staging directory.
 * @param root - staging cache root.
 * @param sessionId - DSH session identity used in the directory name.
 * @param drafts - module name to source.
 * @returns the staging area, which the caller must close.
 */
export async function materializeDrafts(
  root: string,
  sessionId: string,
  drafts: ReadonlyMap<string, string>,
): Promise<StagingArea> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const prefix = sessionId.replace(/[^A-Za-z0-9_-]/gu, '').slice(-24) || 'session';
  const dir = await mkdtemp(join(root, `${prefix}-`));
  const names = [...drafts.keys()].sort();
  for (const name of names) {
    const source = drafts.get(name);
    if (source === undefined) continue;
    await writeFile(join(dir, `${name}.py`), source, { encoding: 'utf8', mode: 0o600 });
  }
  return {
    dir,
    names,
    close: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Remove staging directories older than the given age.
 * @param root - staging cache root.
 * @param olderThanMs - age threshold in milliseconds.
 * @param now - current epoch milliseconds.
 * @returns the number of removed directories.
 */
export async function sweepStaging(
  root: string,
  olderThanMs: number,
  now: number,
): Promise<number> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return 0;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const path = join(root, entry.name);
    try {
      const info = await stat(path);
      if (now - info.mtimeMs < olderThanMs) continue;
      await rm(path, { recursive: true, force: true });
      removed += 1;
    } catch {
      // A concurrent sweep or an unreadable entry is not fatal.
    }
  }
  return removed;
}
