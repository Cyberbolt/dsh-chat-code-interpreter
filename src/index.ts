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

import type { Context } from '@deepseek-ai/cordis';
import { createRuntime, install } from './plugin.js';

/** Plugin name used by the Loader and diagnostics. */
export const name = 'chat-code-interpreter';

/** Host services this plugin needs before it can activate. */
export const inject = ['tools'];

/**
 * Mount the interpreter tool in the calling agent scope.
 * @param ctx - mounting context.
 */
export function apply(ctx: Context): void {
  install(ctx, createRuntime(ctx));
}
