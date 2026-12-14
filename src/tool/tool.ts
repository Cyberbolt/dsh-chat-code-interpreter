/**
 * The model-facing `run_python` tool definition.
 *
 * The definition is registered as a plain object rather than through
 * `defineTool`, because a published plugin must not require a second copy of
 * the host's DSH packages at runtime: every Host shape is mirrored in
 * `src/dsh/contracts.ts`, and argument validation lives in this package.
 * @module dsh-chat-code-interpreter/tool
 */

import type { AgentView, SessionView, ToolDefinition } from '../dsh/contracts.js';
import { parseRunArgs } from './args.js';
import type { RunPythonOutput } from '../core/contracts.js';
import { RUN_PYTHON_DESCRIPTION } from './description.js';
import { RUN_PYTHON, TOOL_TIMEOUT_MS } from '../core/limits.js';
import { renderRunOutput } from './render.js';
import { RUN_PYTHON_OUTPUT_SCHEMA, RUN_PYTHON_PARAMETERS } from './schema.js';
import type { InterpreterRuntime } from '../runtime/runtime.js';

const releasedAgents = new WeakSet<AgentView>();

/**
 * Build the `run_python` tool definition.
 * @param runtime - interpreter runtime shared by every chat agent.
 * @returns a registry-ready tool definition.
 */
export function createRunPython(runtime: InterpreterRuntime): ToolDefinition {
  return {
    name: RUN_PYTHON,
    description: RUN_PYTHON_DESCRIPTION,
    parameters: RUN_PYTHON_PARAMETERS,
    output: {
      schema: RUN_PYTHON_OUTPUT_SCHEMA,
      render: (_args, value) => renderRunOutput(value),
    },
    timeoutMs: TOOL_TIMEOUT_MS,
    async execute(rawArgs, exec): Promise<RunPythonOutput> {
      const args = parseRunArgs(rawArgs);
      const agent = requireSessionAgent(exec.agent);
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
function releaseOnAgentDispose(agent: AgentView, runtime: InterpreterRuntime): void {
  if (releasedAgents.has(agent)) return;
  releasedAgents.add(agent);
  const sessionId = agent.session.id;
  const effect = agent.ctx?.effect;
  // A future Host may stop exposing the agent-scoped context; the runtime then
  // simply releases this session when the plugin unloads instead of crashing.
  if (typeof effect !== 'function') {
    void runtime.release(sessionId);
    return;
  }
  try {
    effect.call(agent.ctx, () => () => runtime.release(sessionId), 'chat-code-interpreter.session');
  } catch {
    void runtime.release(sessionId);
  }
}

/**
 * Require the agent view a call needs, with an actionable error when a future
 * Harness changed the execution context.
 * @param agent - agent from the tool execution context.
 * @returns the agent whose session log exists.
 */
function requireSessionAgent(agent: AgentView | undefined): AgentView {
  if (agent === undefined) throw new Error('run_python requires an agent session');
  if (!isSessionView(agent.session)) {
    throw new Error(
      'run_python: this DeepSeek Harness version no longer exposes the session log this plugin needs; update dsh-chat-code-interpreter',
    );
  }
  return agent;
}

/**
 * Check the structural session view the runtime folds drafts from.
 * @param value - candidate session object.
 * @returns whether it exposes `id`, `seq`, and `readEvents`.
 */
function isSessionView(value: unknown): value is SessionView {
  if (typeof value !== 'object' || value === null) return false;
  const session = value as { id?: unknown; seq?: unknown; readEvents?: unknown };
  return (
    typeof session.id === 'string' &&
    typeof session.seq === 'number' &&
    typeof session.readEvents === 'function'
  );
}
