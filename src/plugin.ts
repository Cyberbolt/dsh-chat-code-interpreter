/**
 * Cordis wiring: create the runtime, register the tool, and tear both down
 * with the plugin fiber.
 * @module dsh-chat-code-interpreter/plugin
 */

import type { Context } from '@deepseek-ai/cordis';
// Type-only: makes `ctx.tools` resolve on the Cordis context.
import type {} from '@deepseek-ai/dsh-tools';
import { InterpreterRuntime } from './runtime/runtime.js';
import { MontySandbox } from './sandbox/sandbox.js';
import { DraftStore } from './drafts/session-drafts.js';
import { stagingRoot } from './runtime/staging.js';
import { messageOf } from './core/text.js';
import { createRunPython } from './tool/tool.js';

/**
 * Register the tool and the runtime teardown on a context.
 * @param ctx - mounting context (the preset's scope).
 * @param runtime - interpreter runtime to expose.
 */
export function install(ctx: Context, runtime: InterpreterRuntime): void {
  ctx.tools.register(createRunPython(runtime));
  ctx.effect(() => () => runtime.dispose());
  void runtime.sweepCaches().catch((error: unknown) => {
    ctx.logger.warn(`chat-code-interpreter: cache sweep failed: ${messageOf(error)}`);
  });
}

/**
 * Build the production runtime for a mounting context.
 * @param ctx - mounting context.
 * @returns the runtime bound to a fresh Monty pool.
 */
export function createRuntime(ctx: Context): InterpreterRuntime {
  const logger = {
    warn: (message: string): void => {
      ctx.logger.warn(message);
    },
  };
  return new InterpreterRuntime({
    sandbox: new MontySandbox({ logger }),
    drafts: new DraftStore(),
    stagingRoot: stagingRoot(),
    logger,
  });
}
