/**
 * Cordis wiring: create the runtime, register the tool, and tear both down
 * with the plugin fiber.
 * @module dsh-chat-code-interpreter/plugin
 */

import type { DshContext, LoggerLike, ToolsService } from './dsh/contracts.js';
import { InterpreterRuntime } from './runtime/runtime.js';
import { MontySandbox } from './sandbox/sandbox.js';
import { DraftStore } from './drafts/session-drafts.js';
import { stagingRoot } from './runtime/staging.js';
import { messageOf } from './core/text.js';
import { createRunPython } from './tool/tool.js';

/**
 * Activate the plugin without letting a Host change break the Chat preset.
 *
 * A preset child that throws during activation can make the whole preset fail
 * to compose, which would remove Chat rather than one tool. A future Harness
 * that renames or removes a surface therefore disables `run_python` with a
 * logged error instead; `docs/COMPATIBILITY.md` records the adaptation steps.
 * @param ctx - mounting context (the preset's scope).
 */
export function activate(ctx: DshContext): void {
  try {
    if (!isToolsService(ctx.tools)) {
      reportError(
        ctx,
        'the Harness no longer exposes ctx.tools.register(); run_python was not registered',
      );
      return;
    }
    install(ctx, createRuntime(ctx));
  } catch (error) {
    reportError(ctx, `activation failed: ${messageOf(error)}`);
  }
}

/**
 * Register the tool and the runtime teardown on a context.
 * @param ctx - mounting context (the preset's scope).
 * @param runtime - interpreter runtime to expose.
 */
export function install(ctx: DshContext, runtime: InterpreterRuntime): void {
  ctx.tools.register(createRunPython(runtime));
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => runtime.dispose());
  }
  void runtime.sweepCaches().catch((error: unknown) => {
    loggerOf(ctx).warn(`chat-code-interpreter: cache sweep failed: ${messageOf(error)}`);
  });
}

/**
 * Build the production runtime for a mounting context.
 * @param ctx - mounting context.
 * @returns the runtime bound to a fresh Monty pool.
 */
export function createRuntime(ctx: DshContext): InterpreterRuntime {
  const logger = loggerOf(ctx);
  return new InterpreterRuntime({
    sandbox: new MontySandbox({ logger }),
    drafts: new DraftStore(logger),
    stagingRoot: stagingRoot(),
    logger,
  });
}

/**
 * True when a Host value looks like the tool registry the plugin registers in.
 * @param value - candidate `ctx.tools`.
 * @returns whether `register` is callable.
 */
function isToolsService(value: unknown): value is ToolsService {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { register?: unknown }).register === 'function'
  );
}

/**
 * Log through the Host logger, falling back to stderr when it is missing.
 * @param ctx - mounting context.
 * @returns a logger that always accepts a message.
 */
function loggerOf(ctx: DshContext): LoggerLike {
  const logger = ctx.logger;
  if (logger !== undefined && typeof logger.warn === 'function') return logger;
  return { warn: (message: string) => process.stderr.write(`${message}\n`) };
}

/**
 * Report a compatibility failure through the best sink the Host still offers.
 * @param ctx - mounting context.
 * @param message - failure description without the plugin prefix.
 */
function reportError(ctx: DshContext, message: string): void {
  const line = `chat-code-interpreter: ${message}`;
  const logger = ctx.logger;
  if (logger !== undefined && typeof logger.error === 'function') logger.error(line);
  else loggerOf(ctx).warn(line);
}
