/**
 * Classify caught sandbox errors into Python failures (a normal tool result)
 * and infrastructure failures (a thrown tool error).
 *
 * The classification is structural rather than `instanceof` based: the plugin
 * never imports the native Monty module at activation time, and a second copy
 * of a DSH error class must not change the classification.
 * @module dsh-chat-code-interpreter/errors
 */

import {
  FEED_LIMIT_SECS,
  LIMITATIONS_URL,
  MAX_MEMORY_BYTES,
  MAX_TOTAL_SLEEP_SECS,
  TRACEBACK_LIMIT_CHARS,
} from '../core/limits.js';
import { clip, messageOf } from '../core/text.js';

const NOT_IMPLEMENTED_HINT = `Monty implements a subset of CPython 3.15; rewrite the unsupported construct instead of retrying (for example try/finally instead of with, or a built-in exception class instead of a custom one). Details: ${LIMITATIONS_URL}`;
const MODULE_HINT = `That module is not available in the sandbox; use only the supported standard-library subset or implement it in code. Details: ${LIMITATIONS_URL}`;
const PERMISSION_HINT =
  'The sandbox can only reach its private /work directory; host files, environment variables and the network are unavailable.';
const MEMORY_HINT = `The ${Math.round(MAX_MEMORY_BYTES / 1_000_000)} MB memory limit was exceeded; the session survived. Process the data in smaller batches.`;
const FEED_TIMEOUT_HINT = `Execution hit the ${FEED_LIMIT_SECS} s limit; variables and imports are unchanged. Split the work into smaller calls.`;
const SLEEP_HINT = `The sandbox sleep budget (${MAX_TOTAL_SLEEP_SECS} s) is exhausted; replace time.sleep with computation.`;

/** Classified sandbox failure. */
export type SandboxFailure =
  | {
      readonly kind: 'python';
      readonly errorType: string;
      readonly traceback: string;
      readonly hint: string;
    }
  | {
      readonly kind: 'infrastructure';
      readonly message: string;
    };

/**
 * Classify one caught sandbox error.
 * @param error - any value thrown while feeding the sandbox.
 * @returns a Python failure or an infrastructure failure description.
 */
export function classifySandboxError(error: unknown): SandboxFailure {
  const className = errorClassName(error);
  if (className === 'MontyCrashedError') {
    return {
      kind: 'infrastructure',
      message: 'the Python interpreter crashed and its session state was lost',
    };
  }
  if (
    className === 'ProtocolError' ||
    className === 'MontyConfigurationError' ||
    className === 'MontyDisconnectError' ||
    className === 'MontyShutdown'
  ) {
    return {
      kind: 'infrastructure',
      message: `the Python interpreter failed: ${messageOf(error)}`,
    };
  }
  if (
    className === 'MontySyntaxError' ||
    className === 'MontyRuntimeError' ||
    className === 'MontyTypingError'
  ) {
    const exception = readException(error);
    const errorType =
      className === 'MontySyntaxError'
        ? 'SyntaxError'
        : className === 'MontyTypingError'
          ? 'TypeError'
          : exception.typeName;
    const detail = exception.message;
    return {
      kind: 'python',
      errorType,
      traceback: clip(renderTraceback(error, errorType, detail), TRACEBACK_LIMIT_CHARS),
      hint: hintFor(errorType, detail),
    };
  }
  return {
    kind: 'infrastructure',
    message: `the Python interpreter failed: ${messageOf(error)}`,
  };
}

function errorClassName(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const constructor = (error as { constructor?: { name?: string } }).constructor;
  return constructor?.name ?? error.name;
}

function readException(error: unknown): { readonly typeName: string; readonly message: string } {
  const fallback = { typeName: 'Error', message: messageOf(error) };
  if (typeof error !== 'object' || error === null) return fallback;
  const exception = (error as { exception?: unknown }).exception;
  if (typeof exception !== 'object' || exception === null) return fallback;
  const typeName = (exception as { typeName?: unknown }).typeName;
  const message = (exception as { message?: unknown }).message;
  return {
    typeName: typeof typeName === 'string' && typeName.length > 0 ? typeName : fallback.typeName,
    message: typeof message === 'string' && message.length > 0 ? message : fallback.message,
  };
}

function renderTraceback(error: unknown, errorType: string, detail: string): string {
  if (typeof error === 'object' && error !== null) {
    const display = (error as { display?: unknown }).display;
    if (typeof display === 'function') {
      try {
        const rendered = (display as (format?: string) => unknown).call(error, 'traceback');
        if (typeof rendered === 'string' && rendered.length > 0) return rendered;
      } catch {
        // Fall through to the summary form.
      }
    }
  }
  return `${errorType}: ${detail}`;
}

function hintFor(errorType: string, detail: string): string {
  switch (errorType) {
    case 'NotImplementedError':
      return NOT_IMPLEMENTED_HINT;
    case 'ModuleNotFoundError':
      return MODULE_HINT;
    case 'PermissionError':
      return PERMISSION_HINT;
    case 'MemoryError':
      return MEMORY_HINT;
    case 'TimeoutError':
      if (/time limit exceeded/u.test(detail)) return FEED_TIMEOUT_HINT;
      if (/sleep/u.test(detail)) return SLEEP_HINT;
      return '';
    default:
      return '';
  }
}
