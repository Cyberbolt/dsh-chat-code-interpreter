/**
 * Compile-time compatibility checks between the local Host mirrors and the
 * real DSH packages installed as devDependencies.
 *
 * This file is type-checked by `pnpm typecheck` (vitest does not run it) and
 * pinned to the supported floor, so the mirror cannot silently drift from the
 * Host shapes the plugin consumes. The CI compatibility job repeats the same
 * check with the newest published DSH.
 * @module dsh-chat-code-interpreter/tests/compat-contracts
 */

import type { Agent as HostAgent } from '@deepseek-ai/dsh-agent';
import type { Context as HostContext } from '@deepseek-ai/cordis';
import type {
  JsonSchemaNode as HostJsonSchemaNode,
  ToolDefinition as HostToolDefinition,
} from '@deepseek-ai/dsh-tools';
import type {
  Session as HostSession,
  SessionEvent as HostSessionEvent,
} from '@deepseek-ai/dsh-session';
import type {
  AgentView,
  DshContext,
  JsonSchemaNode,
  SessionEventView,
  SessionView,
  ToolCallDataView,
  ToolDefinition,
} from '../../src/dsh/contracts.js';

/** Fails compilation unless the argument is exactly `true`. */
type Expect<T extends true> = T;

/** Whether `From` is assignable to `To`. */
type IsAssignable<From, To> = [From] extends [To] ? true : false;

/** The registry must accept the definition this plugin builds. */
export type ToolDefinitionAccepted = Expect<IsAssignable<ToolDefinition, HostToolDefinition>>;

/** The mounting context handed to `apply` must satisfy the plugin's view. */
export type ContextAccepted = Expect<IsAssignable<HostContext, DshContext>>;

/** The executing Agent must expose the session and scoped context we read. */
export type AgentAccepted = Expect<IsAssignable<HostAgent, AgentView>>;

/** The live Session must satisfy the draft-fold view. */
export type SessionAccepted = Expect<IsAssignable<HostSession, SessionView>>;

/** The committed event union must satisfy the structural event view. */
export type SessionEventAccepted = Expect<IsAssignable<HostSessionEvent, SessionEventView>>;

/** The `tool/call` payload must keep the fields the draft fold parses. */
export type ToolCallPayloadAccepted = Expect<
  IsAssignable<Extract<HostSessionEvent, { type: 'tool/call' }>['data'], ToolCallDataView>
>;

/** The output schema this plugin emits must stay inside the Host schema shape. */
export type JsonSchemaAccepted = Expect<IsAssignable<HostJsonSchemaNode, JsonSchemaNode>>;
