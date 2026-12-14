/**
 * Fixtures shared by the unit and integration tests.
 * @module tests/helpers
 */

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import type {
  EventSource,
  SandboxFeedOutcome,
  SandboxFeedRequest,
  SandboxHost,
} from '../src/core/contracts.js';

/**
 * Build a committed `tool/call` event.
 * @param seq - event sequence number.
 * @param callId - call identity.
 * @param args - arguments to serialize.
 * @param name - tool name, `run_python` by default.
 * @returns the event, cast to the committed union.
 */
export function toolCall(
  seq: number,
  callId: string,
  args: unknown,
  name = 'run_python',
): SessionEvent {
  return {
    type: 'tool/call',
    seq,
    time: 0,
    data: { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) },
  } as unknown as SessionEvent;
}

/**
 * Build a committed event of another type.
 * @param seq - event sequence number.
 * @returns a `turn/start` event.
 */
export function turnStart(seq: number): SessionEvent {
  return { type: 'turn/start', seq, time: 0, data: { turn: 1 } } as unknown as SessionEvent;
}

/** In-memory session log implementing {@link EventSource}. */
export class FakeSession implements EventSource {
  readonly id: string;
  readonly events: SessionEvent[] = [];

  constructor(id = 'session-test') {
    this.id = id;
  }

  get seq(): number {
    return this.events.length;
  }

  async readEvents(fromSeq = 0): Promise<readonly SessionEvent[]> {
    return this.events.slice(fromSeq);
  }

  push(...events: SessionEvent[]): void {
    this.events.push(...events);
  }
}

/** Sandbox host that records its requests and replays a fixed outcome. */
export class FakeSandbox implements SandboxHost {
  readonly feeds: SandboxFeedRequest[] = [];
  readonly staged: Array<ReadonlyMap<string, string>> = [];
  outcome: SandboxFeedOutcome = { kind: 'ok', value: 42, fresh: false, restored: false };
  prints: Array<{ readonly stream: 'stdout' | 'stderr'; readonly text: string }> = [];
  disposed = false;
  readonly released: string[] = [];
  sweptSnapshots = 0;

  async feed(request: SandboxFeedRequest): Promise<SandboxFeedOutcome> {
    this.feeds.push(request);
    for (const print of this.prints) request.onPrint(print.stream, print.text);
    const files = new Map<string, string>();
    for (const name of await readdir(request.stagingDir)) {
      files.set(name, await readFile(join(request.stagingDir, name), 'utf8'));
    }
    this.staged.push(files);
    return this.outcome;
  }

  async release(sessionId: string): Promise<void> {
    this.released.push(sessionId);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
  }

  async sweepSnapshots(_now: number): Promise<number> {
    this.sweptSnapshots += 1;
    return 0;
  }
}

/**
 * Create an isolated temporary directory.
 * @param prefix - name prefix.
 * @returns the absolute path of the directory.
 */
export async function temporaryDir(prefix: string): Promise<string> {
  return await mkdtemp(join(tmpdir(), prefix));
}

/**
 * Remove a temporary directory.
 * @param path - directory path.
 */
export async function removeDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}
