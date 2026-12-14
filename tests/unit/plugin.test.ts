import { describe, expect, it } from 'vitest';
import type {
  AgentView,
  DshContext,
  ToolDefinition,
  ToolRunContext,
} from '../../src/dsh/contracts.js';
import type { InterpretRequest } from '../../src/runtime/runtime.js';
import type { InterpreterRuntime } from '../../src/runtime/runtime.js';
import { activate, install } from '../../src/plugin.js';
import { apply } from '../../src/index.js';
import { FakeSession } from '../helpers.js';

interface FakeContext {
  readonly registered: ToolDefinition[];
  readonly effects: Array<() => unknown>;
  readonly warnings: string[];
  readonly errors: string[];
  readonly ctx: DshContext;
}

function fakeContext(): FakeContext {
  const registered: ToolDefinition[] = [];
  const effects: Array<() => unknown> = [];
  const warnings: string[] = [];
  const errors: string[] = [];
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
      error: (message: string) => {
        errors.push(message);
      },
    },
  } as unknown as DshContext;
  return { registered, effects, warnings, errors, ctx };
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
  readonly agent: AgentView;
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

  it('fails with an actionable error when the Host session view is gone', async () => {
    const fake = fakeContext();
    const runtime = fakeRuntime();
    install(fake.ctx, runtime.runtime);
    const tool = fake.registered[0];
    if (tool === undefined) throw new Error('tool was not registered');
    const exec = {
      callId: 'call-1',
      signal: new AbortController().signal,
      agent: { session: {}, ctx: {} },
    } as unknown as ToolRunContext;
    await expect(tool.execute({ code: '1' }, exec)).rejects.toThrow(/session log/u);
  });
});

describe('activate', () => {
  it('logs instead of throwing when ctx.tools.register is gone', () => {
    const errors: string[] = [];
    const ctx = {
      tools: {},
      effect: () => {},
      logger: { warn: () => {}, error: (message: string) => errors.push(message) },
    } as unknown as DshContext;
    expect(() => activate(ctx)).not.toThrow();
    expect(errors.join('\n')).toMatch(/ctx\.tools\.register/u);
  });

  it('logs instead of throwing when registration fails', () => {
    const errors: string[] = [];
    const ctx = {
      tools: {
        register: () => {
          throw new Error('registry rejected the definition');
        },
      },
      effect: () => {},
      logger: { warn: () => {}, error: (message: string) => errors.push(message) },
    } as unknown as DshContext;
    expect(() => activate(ctx)).not.toThrow();
    expect(errors.join('\n')).toMatch(/activation failed: registry rejected/u);
  });
});

describe('apply', () => {
  it('stays inert on the profile row that only carries the browser half', () => {
    const fake = fakeContext();
    apply(fake.ctx, { installTool: false });
    expect(fake.registered).toHaveLength(0);
    expect(fake.effects).toHaveLength(0);
  });

  it('installs the tool for missing, empty, or tool-enabled row configs', () => {
    const configs: unknown[] = [undefined, {}, { installTool: true }, null, 'unexpected'];
    for (const config of configs) {
      const errors: string[] = [];
      const ctx = {
        tools: {},
        effect: () => {},
        logger: { warn: () => {}, error: (message: string) => errors.push(message) },
      } as unknown as DshContext;
      expect(() => apply(ctx, config)).not.toThrow();
      expect(errors.join('\n')).toMatch(/ctx\.tools\.register/u);
    }
  });
});
