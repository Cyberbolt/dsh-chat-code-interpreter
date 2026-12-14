/**
 * Validation of the model-facing `run_python` arguments.
 * @module dsh-chat-code-interpreter/args
 */

import type { RunPythonArgs } from '../core/contracts.js';
import { MAX_CODE_CHARS, MAX_MODULE_NAME_CHARS, MODULE_NAME_PATTERN } from '../core/limits.js';

const KNOWN_KEYS = new Set(['code', 'save_as', 'reset']);

/**
 * Validate and narrow the raw tool arguments. Raw JSON-Schema tools own their
 * input validation, so every type and range check happens here.
 * @param raw - losslessly snapshotted model arguments.
 * @returns the typed arguments.
 * @throws {Error} with a model-readable reason when the input is invalid.
 */
export function parseRunArgs(raw: unknown): RunPythonArgs {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('run_python expects an object argument');
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!KNOWN_KEYS.has(key)) throw new Error(`run_python does not accept the "${key}" argument`);
  }

  const code = record['code'];
  if (typeof code !== 'string' || code.length === 0) {
    throw new Error('run_python requires a non-empty "code" string');
  }
  if (code.length > MAX_CODE_CHARS) {
    throw new Error(`"code" must be at most ${MAX_CODE_CHARS} characters`);
  }

  const saveAs = record['save_as'];
  if (saveAs !== undefined) {
    if (
      typeof saveAs !== 'string' ||
      saveAs.length > MAX_MODULE_NAME_CHARS ||
      !MODULE_NAME_PATTERN.test(saveAs)
    ) {
      throw new Error(
        '"save_as" must be a Python module name: letters, digits and underscores, not starting with a digit',
      );
    }
  }

  const reset = record['reset'];
  if (reset !== undefined && typeof reset !== 'boolean') {
    throw new Error('"reset" must be a boolean');
  }

  return {
    code,
    ...(saveAs === undefined ? {} : { saveAs }),
    ...(reset === true ? { reset: true } : {}),
  };
}
