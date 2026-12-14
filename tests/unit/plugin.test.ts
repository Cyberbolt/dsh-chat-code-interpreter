import { describe, expect, it } from 'vitest';
import type { Context } from '@deepseek-ai/cordis';
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools';
import type { InterpretRequest } from '../../src/runtime/runtime.js';
import type { InterpreterRuntime } from '../../src/runtime/runtime.js';
import { install } from '../../src/plugin.js';
import { FakeSession } from '../helpers.js';

interface FakeContext {
  readonly registered: ToolDefinition[];
  readonly effects: Array<() => unknown>;
  readonly warnings: string[];
  readonly ctx: Context;
}

function fakeContext(): FakeContext {
  const registered: ToolDefinition[] = [];
  const effects: Array<() => unknown> = [];
  const warnings: string[] = [];
  const ctx = {
    tools: {
      register: (tool: ToolDefinition) => {
        registered.push(tool);
        return () => {};
      },
    },
    effect: (callback: () => unknown) => {
      effects.push(callback);
      return () => {};
    },
    logger: {
      warn: (message: string) => {
        warnings.push(message);
      },
    },
  } as unknown as Context;
  return { registered, effects, warnings, ctx };
}

interface FakeRuntime {
  readonly runtime: InterpreterRuntime;
  readonly runs: InterpretRequest[];
  readonly released: string[];
  disposed: boolean;
  swept: boolean;
}

function fakeRuntime(): FakeRuntime {
  const runs: InterpretRequest[] = [];
  const released: string[] = [];
  const state = {
    runs,
    released,
    disposed: false,
    swept: false,
    runtime: {
      run: async (request: InterpretRequest) => {
        runs.push(request);
        return {
          ok: true,
          stdout: '',
          stderr: '',
          value: '2',
          traceback: '',
          error_type: '',
          hint: '',
          drafts: [],
          saved: '',
          reset: false,
          fresh: false,
          restored: false,
        };
      },
      release: async (sessionId: string) => {
        released.push(sessionId);
      },
      dispose: async () => {
        state.disposed = true;
      },
      sweepCaches: async () => {
        state.swept = true;
      },
    } as unknown as InterpreterRuntime,
  };
  return state;
}

function agentFixture(): {
  readonly agent: {
    session: FakeSession;
    ctx: { effect: (callback: () => unknown) => () => void };
  };
  readonly effects: Array<() => unknown>;
} {
  const effects: Array<() => unknown> = [];
  return {
    effects,
    agent: {
      session: new FakeSession(),
      ctx: {
        effect: (callback: () => unknown) => {
          effects.push(callback);
          return () => {};
        },
      },
    },
  };
}

describe('install', () => {
  it('registers run_python and a teardown effect', () => {
    const fake = fakeContext();
    const runtime = fakeRuntime();
    install(fake.ctx, runtime.runtime);
    expect(fake.registered).toHaveLength(1);
    const tool = fake.registered[0];
    if (tool === undefined) throw new Error('tool was not registered');
    expect(tool.name).toBe('run_python');
    expect(tool.description.length).toBeGreaterThan(100);
    expect(fake.effects).toHaveLength(1);
    expect(runtime.swept).toBe(true);
  });

  it('executes through the runtime and releases the agent session once', async () => {
    const fake = fakeContext();
    const runtime = fakeRuntime();
    install(fake.ctx, runtime.runtime);
    const tool = fake.registered[0];
    if (tool === undefined) throw new Error('tool was not registered');
    const fixture = agentFixture();
    const exec = {
      callId: 'call-1',
      signal: new AbortController().signal,
      agent: fixture.agent,
    } as unknown as ToolRunContext;

    await tool.execute({ code: '1 + 1' }, exec);
    await tool.execute({ code: '2 + 2' }, exec);
    expect(runtime.runs).toHaveLength(2);
    expect(runtime.runs[0]?.callId).toBe('call-1');
    expect(fixture.effects).toHaveLength(1);
    const register = fixture.effects[0];
    if (register === undefined) throw new Error('agent effect was not registered');
    const disposer = register();
    if (typeof disposer === 'function') await disposer();
    expect(runtime.released).toEqual([fixture.agent.session.id]);
  });

  it('rejects invalid arguments and missing agents', async () => {
    const fake = fakeContext();
    const runtime = fakeRuntime();
    install(fake.ctx, runtime.runtime);
    const tool = fake.registered[0];
    if (tool === undefined) throw new Error('tool was not registered');
    const exec = {
      callId: 'call-1',
      signal: new AbortController().signal,
    } as unknown as ToolRunContext;
    await expect(tool.execute({}, exec)).rejects.toThrow(/code/u);
    await expect(tool.execute({ code: '1' }, exec)).rejects.toThrow(/agent session/u);
  });

  it('exposes a supported output schema and model schema', async () => {
    const fake = fakeContext();
    const runtime = fakeRuntime();
    install(fake.ctx, runtime.runtime);
    const tool = fake.registered[0];
    if (tool === undefined) throw new Error('tool was not registered');
    const { assertSupportedJsonSchema, projectToolSchema } = await import('@deepseek-ai/dsh-tools');
    expect(() => assertSupportedJsonSchema(tool.output.schema)).not.toThrow();
    const schema = projectToolSchema(tool, true);
    expect(schema.name).toBe('run_python');
    expect(schema.parameters).toMatchObject({ type: 'object' });
  });
});
