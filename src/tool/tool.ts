/**
 * The model-facing `run_python` tool definition.
 *
 * The definition is registered as a plain object rather than through
 * `defineTool`, because a published plugin must not require a second copy of
 * the host's DSH packages at runtime: imports from `@deepseek-ai/dsh-*` are
 * type-only here, and argument validation lives in this package.
 * @module dsh-chat-code-interpreter/tool
 */

import type { Agent } from '@deepseek-ai/dsh-agent';
import type { JsonSchemaNode, ToolDefinition } from '@deepseek-ai/dsh-tools';
import { parseRunArgs } from './args.js';
import type { RunPythonOutput } from '../core/contracts.js';
import { RUN_PYTHON_DESCRIPTION } from './description.js';
import { RUN_PYTHON, TOOL_TIMEOUT_MS } from '../core/limits.js';
import { renderRunOutput } from './render.js';
import type { InterpreterRuntime } from '../runtime/runtime.js';

const PARAMETERS: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    code: {
      type: 'string',
      description:
        "Python source. Its last expression's value is returned; print output is captured.",
    },
    save_as: {
      type: 'string',
      description:
        'Optional module name ([A-Za-z_][A-Za-z0-9_]*). Records this code as /work/<name>.py for later calls.',
    },
    reset: {
      type: 'boolean',
      description:
        'Start a fresh interpreter session first, discarding variables and imports (saved drafts remain).',
    },
  },
  required: ['code'],
};

const OUTPUT_SCHEMA: JsonSchemaNode = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    stdout: { type: 'string' },
    stderr: { type: 'string' },
    value: { type: 'string' },
    traceback: { type: 'string' },
    error_type: { type: 'string' },
    hint: { type: 'string' },
    drafts: { type: 'array', items: { type: 'string' } },
    saved: { type: 'string' },
    reset: { type: 'boolean' },
    fresh: { type: 'boolean' },
    restored: { type: 'boolean' },
  },
  required: [
    'ok',
    'stdout',
    'stderr',
    'value',
    'traceback',
    'error_type',
    'hint',
    'drafts',
    'saved',
    'reset',
    'fresh',
    'restored',
  ],
};

const releasedAgents = new WeakSet<Agent>();

/**
 * Build the `run_python` tool definition.
 * @param runtime - interpreter runtime shared by every chat agent.
 * @returns a registry-ready tool definition.
 */
export function createRunPython(runtime: InterpreterRuntime): ToolDefinition {
  return {
    name: RUN_PYTHON,
    description: RUN_PYTHON_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => renderRunOutput(value),
    },
    timeoutMs: TOOL_TIMEOUT_MS,
    async execute(rawArgs, exec): Promise<RunPythonOutput> {
      const args = parseRunArgs(rawArgs);
      const agent = exec.agent;
      if (agent === undefined) throw new Error('run_python requires an agent session');
      releaseOnAgentDispose(agent, runtime);
      return await runtime.run({
        args,
        session: agent.session,
        callId: String(exec.callId),
        signal: exec.signal,
      });
    },
  };
}

/**
 * Release the interpreter session when its agent is disposed, exactly once.
 * @param agent - agent executing the call.
 * @param runtime - runtime owning the session state.
 */
function releaseOnAgentDispose(agent: Agent, runtime: InterpreterRuntime): void {
  if (releasedAgents.has(agent)) return;
  releasedAgents.add(agent);
  const sessionId = agent.session.id;
  try {
    agent.ctx.effect(() => () => runtime.release(sessionId), 'chat-code-interpreter.session');
  } catch {
    void runtime.release(sessionId);
  }
}
