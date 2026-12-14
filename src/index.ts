/**
 * DeepSeek Harness bundle entry: a Monty-backed Python interpreter for the
 * Chat agent preset.
 *
 * The bundle's patch mounts this plugin inside `preset-chat`, so only chat
 * agents receive the tool. Draft modules are derived from committed
 * `tool/call` events: the session log is the only source of truth, which makes
 * forks and resumes inherit drafts without copying directories.
 * @module dsh-chat-code-interpreter
 */

import type { DshContext } from './dsh/contracts.js';
import { activate } from './plugin.js';

/** Plugin name used by the Loader and diagnostics. */
export const name = 'chat-code-interpreter';

/** Host services this plugin needs before it can activate. */
export const inject = ['tools'];

/**
 * Row configuration this bundle's patch supplies.
 *
 * The Loader passes a row's `config` to `apply` verbatim when the plugin
 * declares no `Config` schema, so both rows of this bundle read one optional
 * key instead of depending on `@deepseek-ai/schemastery`.
 */
export interface RowConfig {
  /**
   * `false` on the profile-level row that exists only so the Web client module
   * system discovers this package's `dsh.client` browser half. The Chat preset
   * row omits the key, so `run_python` is installed exactly where Chat agents
   * run and nowhere else.
   */
  readonly installTool?: boolean;
}

/**
 * Mount the interpreter tool in the calling agent scope, unless the row only
 * carries the browser half.
 * @param ctx - mounting context.
 * @param config - row configuration; unknown shapes keep the tool installed.
 */
export function apply(ctx: DshContext, config?: unknown): void {
  if (isBrowserHalfRow(config)) return;
  activate(ctx);
}

/**
 * Whether a row exists only to publish the browser half of this package.
 * @param config - raw row configuration.
 * @returns whether the row asked for the browser half alone.
 */
function isBrowserHalfRow(config: unknown): boolean {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return false;
  return (config as RowConfig).installTool === false;
}
