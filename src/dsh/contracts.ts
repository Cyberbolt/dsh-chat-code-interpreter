/**
 * Local mirror of the DeepSeek Harness host contracts this plugin consumes.
 *
 * The plugin ships **no runtime dependency** on any `@deepseek-ai/*` package.
 * Keeping the shapes local is what makes that possible, and it concentrates
 * every Host coupling into this one file: when a DSH release changes one of
 * the shapes below, the adapter is edited here instead of across the plugin.
 *
 * Verified against DSH 0.3.0-rc.1 (the supported floor) and checked against
 * newer published releases by `tests/compat`. The mirrors are intentionally
 * *views*: they declare only the members this plugin reads or writes, so a
 * Host type may grow fields without breaking the plugin. See
 * `docs/COMPATIBILITY.md` for the version policy and the adaptation steps.
 *
 * Host counterparts, all in the installed DSH packages:
 *   - `ctx.tools.register(tool)` — `@deepseek-ai/dsh-tools` ToolRegistry
 *   - `ToolDefinition` / `ToolOutputDefinition` / `ToolRunContext`
 *   - `ctx.effect(...)` — `@deepseek-ai/cordis` Fiber.effect
 *   - `Agent.session` / `Agent.ctx` — `@deepseek-ai/dsh-agent` runtime Agent
 *   - `Session.seq` / `Session.readEvents` and the `tool/call` event
 *   - `ctx.logger` — `@deepseek-ai/cordis` LoggerService
 * @module dsh-chat-code-interpreter/dsh-contracts
 */

/** Lossless JSON value, as the Host stores tool arguments and results. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** JSON Schema value kinds the Host accepts in a tool schema. */
export type JsonSchemaType =
  | 'object'
  | 'array'
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'null';

/** Scalar accepted by `enum` and `const` in a tool schema. */
export type JsonSchemaScalar = string | number | boolean | null;

/** The enforced JSON Schema subset shared by tool parameters and tool outputs. */
export interface JsonSchemaNode {
  type?: JsonSchemaType;
  oneOf?: JsonSchemaNode[];
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchemaNode;
  enum?: JsonSchemaScalar[];
  const?: JsonSchemaScalar;
  description?: string;
  title?: string;
  default?: JsonValue;
  examples?: JsonValue;
}

/** One text content block handed to the model. */
export interface TextBlock {
  readonly type: 'text';
  readonly text: string;
}

/** Content block this plugin produces; the Host accepts it in the union. */
export type ContentBlock = TextBlock;

/** Canonical output declaration: a schema plus a pure renderer to content. */
export interface ToolOutputDefinition {
  readonly schema: JsonSchemaNode;
  render(args: unknown, value: JsonValue): ContentBlock[];
}

/** One registered tool, viewed with the fields this plugin sets. */
export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly output: ToolOutputDefinition;
  /** Declarative only: enforced by the Host's timeout policy, never sent to the model. */
  readonly timeoutMs?: number;
  execute(args: unknown, exec: ToolRunContext): Promise<unknown>;
}

/**
 * Execution context handed to a tool body (`ToolRunContext` in the Host).
 * Extra Host members are ignored; missing Host members are handled at runtime.
 */
export interface ToolRunContext {
  /** Caller-owned cancellation signal; a tool must observe or forward it. */
  readonly signal: AbortSignal;
  /** Correlates the call with the committed `tool/call` event. */
  readonly callId?: string;
  /** Agent on whose behalf the call runs. */
  readonly agent?: AgentView;
}

/** Agent-scoped context: only the effect lifecycle is consumed here. */
export interface EffectContext {
  effect(callback: () => unknown, label?: string): unknown;
}

/** Live agent view: the session log plus its scoped context. */
export interface AgentView {
  readonly session: SessionView;
  /** Agent-scoped context; absent only when a future Host stops exposing it. */
  readonly ctx?: EffectContext;
}

/** Structural view of the committed session log the draft fold needs. */
export interface SessionView {
  /** DSH session identity. */
  readonly id: string;
  /** Number of committed events, i.e. the next sequence number. */
  readonly seq: number;
  /**
   * Read committed events of a half-open range.
   * @param fromSeq - first sequence number to include.
   * @returns frozen events in log order.
   */
  readEvents(fromSeq?: number): Promise<readonly SessionEventView[]>;
}

/** One committed session event, viewed with only its identity and payload. */
export interface SessionEventView {
  /** Event type, such as `tool/call`; kept wide so a new type never narrows away. */
  readonly type: string;
  /** Monotonic sequence number within the session. */
  readonly seq: number;
  /** Event payload; interpret it with a runtime guard, never a cast. */
  readonly data?: unknown;
}

/** Payload of the `tool/call` event this plugin folds. */
export interface ToolCallDataView {
  readonly name: string;
  readonly callId: string;
  /** Raw model arguments, stored unparsed as a JSON string. */
  readonly arguments: string;
}

/**
 * Narrow an unknown `tool/call` payload to the field set the draft fold reads.
 * @param data - event payload to check.
 * @returns whether every field the fold needs is present and typed.
 */
export function isToolCallData(data: unknown): data is ToolCallDataView {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  return (
    typeof record['name'] === 'string' &&
    typeof record['callId'] === 'string' &&
    typeof record['arguments'] === 'string'
  );
}

/** The tool registry surface the plugin registers into. */
export interface ToolsService {
  register(tool: ToolDefinition): () => void;
}

/** Minimal logger surface; `error` is used when the Host exposes it. */
export interface LoggerLike {
  warn(message: string): void;
  error?(message: string): void;
}

/**
 * Mounting context (`ctx` in the Host). Only consumed members are declared;
 * `logger` is optional so a Host that moves logging still activates.
 */
export interface DshContext {
  readonly tools: ToolsService;
  effect(callback: () => unknown, label?: string): unknown;
  readonly logger?: LoggerLike;
}
