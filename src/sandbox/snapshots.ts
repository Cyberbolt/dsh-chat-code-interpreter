/**
 * Hibernation snapshots: opaque Monty session dumps kept for interpreters that
 * were closed because another chat session needed a worker.
 *
 * A snapshot is a derived best-effort cache, never durable state: the session
 * log stays the only source of truth, so losing a snapshot only loses the
 * interpreter's variables. Files are written atomically, validated on read,
 * bounded per file and in total, swept by age, and tied to the plugin instance
 * that wrote them so a restart cannot resurrect stale state.
 * @module dsh-chat-code-interpreter/snapshots
 */

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dshPath } from '@deepseek-ai/dsh-home-paths';
import {
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_TOTAL_BYTES,
  PLUGIN_SLUG,
  SNAPSHOT_TMP_STALE_MS,
  SNAPSHOT_TTL_MS,
} from '../core/limits.js';
import { messageOf } from '../core/text.js';

/** Format version of the snapshot container, not of the Monty dump inside it. */
export const SNAPSHOT_FORMAT = 1;

const MAGIC = 'dsh-chat-code-interpreter/snapshot';
const SNAPSHOT_SUFFIX = '.snap';
const TEMPORARY_MARKER = '.tmp-';

/**
 * The cache root for hibernation snapshots.
 * @returns an absolute path under the harness cache category.
 */
export function snapshotRoot(): string {
  return dshPath('cache', PLUGIN_SLUG, 'snapshots');
}

/** Outcome of reading one session's snapshot. */
export type SnapshotRead =
  | { readonly kind: 'none' }
  | { readonly kind: 'state'; readonly bytes: Uint8Array }
  | { readonly kind: 'unusable'; readonly reason: string };

/** Stores and sweeps hibernation snapshots, one per DSH session. */
export interface SnapshotStore {
  /**
   * Read the snapshot of one session.
   * @param sessionId - DSH session identity.
   * @returns the state, nothing, or why a present file cannot be used.
   */
  read(sessionId: string): Promise<SnapshotRead>;
  /**
   * Write the snapshot of one session atomically.
   * @param sessionId - DSH session identity.
   * @param state - opaque Monty dump bytes.
   */
  write(sessionId: string, state: Uint8Array): Promise<void>;
  /**
   * Remove the snapshot of one session.
   * @param sessionId - DSH session identity.
   */
  delete(sessionId: string): Promise<void>;
  /**
   * Remove snapshots and temporary files older than their limits.
   * @param now - current epoch milliseconds.
   * @returns the number of files removed.
   */
  sweep(now: number): Promise<number>;
}

/** Tunables used by tests; production values come from `limits.ts`. */
export interface FileSnapshotStoreOptions {
  /** Cache root; defaults to {@link snapshotRoot}. */
  readonly root?: string;
  /** Per-session byte cap. */
  readonly maxBytes?: number;
  /** Total byte cap for the cache root. */
  readonly maxTotalBytes?: number;
  /** Age after which a snapshot is unusable. */
  readonly ttlMs?: number;
  /** Clock used for snapshot ages. */
  readonly now?: () => number;
}

interface SnapshotHeader {
  readonly magic: string;
  readonly format: number;
  readonly instance: string;
  readonly createdAt: number;
  readonly bytes: number;
  readonly sha256: string;
}

/** Snapshot store backed by files under the Harness cache. */
export class FileSnapshotStore implements SnapshotStore {
  readonly #root: string;
  readonly #maxBytes: number;
  readonly #maxTotalBytes: number;
  readonly #ttlMs: number;
  readonly #now: () => number;
  readonly #instance = randomUUID();

  constructor(options: FileSnapshotStoreOptions = {}) {
    this.#root = options.root ?? snapshotRoot();
    this.#maxBytes = options.maxBytes ?? MAX_SNAPSHOT_BYTES;
    this.#maxTotalBytes = options.maxTotalBytes ?? MAX_SNAPSHOT_TOTAL_BYTES;
    this.#ttlMs = options.ttlMs ?? SNAPSHOT_TTL_MS;
    this.#now = options.now ?? Date.now;
  }

  async read(sessionId: string): Promise<SnapshotRead> {
    const path = this.#path(sessionId);
    let file;
    try {
      file = await readFile(path);
    } catch (error) {
      if (isMissing(error)) return { kind: 'none' };
      return { kind: 'unusable', reason: messageOf(error) };
    }
    const result = this.#decode(file);
    // A file this process cannot use will never be usable later: delete it so
    // the next call does not report the same loss again.
    if (result.kind !== 'state') await this.#remove(path);
    return result;
  }

  async write(sessionId: string, state: Uint8Array): Promise<void> {
    if (state.byteLength > this.#maxBytes) {
      throw new Error(
        `the interpreter state is ${state.byteLength} bytes, over the ${this.#maxBytes}-byte snapshot limit`,
      );
    }
    const payload = Buffer.from(state);
    const header: SnapshotHeader = {
      magic: MAGIC,
      format: SNAPSHOT_FORMAT,
      instance: this.#instance,
      createdAt: this.#now(),
      bytes: payload.byteLength,
      sha256: createHash('sha256').update(payload).digest('hex'),
    };
    const file = Buffer.concat([Buffer.from(`${JSON.stringify(header)}\n`, 'utf8'), payload]);
    await mkdir(this.#root, { recursive: true, mode: 0o700 });
    const path = this.#path(sessionId);
    const temporary = `${path}${TEMPORARY_MARKER}${randomUUID()}`;
    await writeFile(temporary, file, { mode: 0o600 });
    await rename(temporary, path);
    await this.#prune(path);
  }

  async delete(sessionId: string): Promise<void> {
    await rm(this.#path(sessionId), { force: true });
  }

  async sweep(now: number): Promise<number> {
    let names;
    try {
      names = await readdir(this.#root);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const name of names) {
      const temporary = name.includes(TEMPORARY_MARKER);
      if (!temporary && !name.endsWith(SNAPSHOT_SUFFIX)) continue;
      const path = join(this.#root, name);
      try {
        const info = await stat(path);
        const staleAfter = temporary ? SNAPSHOT_TMP_STALE_MS : this.#ttlMs;
        if (now - info.mtimeMs < staleAfter) continue;
        await rm(path, { force: true });
        removed += 1;
      } catch {
        // A concurrent sweep or an unreadable entry is not fatal.
      }
    }
    return removed;
  }

  #decode(file: Buffer): SnapshotRead {
    const newline = file.indexOf(0x0a);
    if (newline <= 0) return { kind: 'unusable', reason: 'the snapshot header is missing' };
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.subarray(0, newline).toString('utf8'));
    } catch {
      return { kind: 'unusable', reason: 'the snapshot header is not valid JSON' };
    }
    if (!isHeader(parsed)) return { kind: 'unusable', reason: 'the snapshot header is not valid' };
    if (parsed.format !== SNAPSHOT_FORMAT) {
      return { kind: 'unusable', reason: `snapshot format ${parsed.format} is not supported` };
    }
    if (parsed.instance !== this.#instance) {
      return { kind: 'unusable', reason: 'the snapshot was written by another Harness process' };
    }
    const payload = file.subarray(newline + 1);
    if (payload.byteLength !== parsed.bytes) {
      return { kind: 'unusable', reason: 'the snapshot payload is truncated' };
    }
    if (payload.byteLength > this.#maxBytes) {
      return { kind: 'unusable', reason: 'the snapshot is larger than the configured limit' };
    }
    const digest = createHash('sha256').update(payload).digest('hex');
    if (digest !== parsed.sha256) {
      return { kind: 'unusable', reason: 'the snapshot checksum does not match' };
    }
    if (this.#now() - parsed.createdAt > this.#ttlMs) {
      return { kind: 'unusable', reason: 'the snapshot expired' };
    }
    return { kind: 'state', bytes: payload };
  }

  /**
   * Keep the cache root under its total byte cap, dropping the oldest files.
   * @param keep - path of the snapshot just written, never pruned here.
   */
  async #prune(keep: string): Promise<void> {
    let names;
    try {
      names = await readdir(this.#root);
    } catch {
      return;
    }
    const files: Array<{ path: string; size: number; mtimeMs: number }> = [];
    for (const name of names) {
      if (!name.endsWith(SNAPSHOT_SUFFIX)) continue;
      const path = join(this.#root, name);
      try {
        const info = await stat(path);
        files.push({ path, size: info.size, mtimeMs: info.mtimeMs });
      } catch {
        // A concurrent writer removed the file.
      }
    }
    let total = files.reduce((sum, file) => sum + file.size, 0);
    if (total <= this.#maxTotalBytes) return;
    files.sort((left, right) => left.mtimeMs - right.mtimeMs);
    for (const file of files) {
      if (total <= this.#maxTotalBytes) return;
      if (file.path === keep) continue;
      try {
        await rm(file.path, { force: true });
        total -= file.size;
      } catch {
        // A concurrent sweep already removed it.
      }
    }
  }

  async #remove(path: string): Promise<void> {
    try {
      await rm(path, { force: true });
    } catch {
      // Losing the cleanup race is harmless.
    }
  }

  #path(sessionId: string): string {
    const name = createHash('sha256').update(sessionId).digest('hex');
    return join(this.#root, `${name}${SNAPSHOT_SUFFIX}`);
  }
}

function isHeader(value: unknown): value is SnapshotHeader {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['magic'] === MAGIC &&
    typeof record['format'] === 'number' &&
    typeof record['instance'] === 'string' &&
    typeof record['createdAt'] === 'number' &&
    typeof record['bytes'] === 'number' &&
    typeof record['sha256'] === 'string'
  );
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
