/**
 * Model-facing text of one `run_python` result.
 *
 * The canonical value is already bounded; this renderer only arranges it and
 * never throws, because a renderer failure would turn a normal result into a
 * tool error.
 * @module dsh-chat-code-interpreter/render
 */

import type { RunPythonOutput } from '../core/contracts.js';

/**
 * Render a canonical result as one text block.
 * @param value - canonical tool value.
 * @returns one model-facing text content block.
 */
export function renderRunOutput(value: unknown): Array<{ type: 'text'; text: string }> {
  if (!isOutput(value)) return [{ type: 'text', text: stringify(value) }];
  const parts: string[] = [];
  const stdout = value.stdout.replace(/\n+$/u, '');
  if (stdout.length > 0) parts.push(stdout);
  const stderr = value.stderr.replace(/\n+$/u, '');
  if (stderr.length > 0) parts.push(`[stderr]\n${stderr}`);
  if (value.ok) {
    if (value.value.length > 0) parts.push(`=> ${value.value}`);
  } else {
    const traceback = value.traceback.trimEnd();
    const lines = traceback.split('\n');
    const summary = lines.at(-1)?.trim() ?? '';
    const body = lines.slice(0, -1).join('\n').trimEnd();
    // Lead with the exception line so a Python failure does not read as a
    // crash; every Python failure leaves the interpreter session usable.
    if (summary.length > 0) parts.push(summary);
    if (body.length > 0) parts.push(body);
    if (traceback.length === 0) parts.push(value.error_type || 'Error');
    if (value.hint.length > 0) parts.push(value.hint);
    parts.push('(Session and variables were kept.)');
  }
  if (value.fresh && !value.reset) {
    parts.push('(A fresh interpreter session was started; earlier variables are gone.)');
  }
  if (value.restored && !value.reset) {
    parts.push('(The interpreter was restored from hibernation; earlier variables are back.)');
  }
  if (value.drafts.length > 0) parts.push(`Drafts: ${value.drafts.join(', ')}`);
  if (value.saved.length > 0) {
    parts.push(
      value.drafts.includes(value.saved)
        ? `Updated /work/${value.saved}.py for later calls (an import already run in this session keeps its earlier version; use reset: true or exec to reload).`
        : `Recorded /work/${value.saved}.py; available to later calls.`,
    );
  }
  if (parts.length === 0) parts.push('(no output)');
  return [{ type: 'text', text: parts.join('\n\n') }];
}

function isOutput(value: unknown): value is RunPythonOutput {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['ok'] === 'boolean' &&
    typeof record['stdout'] === 'string' &&
    typeof record['stderr'] === 'string' &&
    typeof record['value'] === 'string' &&
    typeof record['traceback'] === 'string' &&
    typeof record['error_type'] === 'string' &&
    typeof record['hint'] === 'string' &&
    Array.isArray(record['drafts']) &&
    record['drafts'].every((name) => typeof name === 'string') &&
    typeof record['saved'] === 'string' &&
    typeof record['reset'] === 'boolean' &&
    typeof record['fresh'] === 'boolean' &&
    // Results stored before hibernation existed lack this field; render them.
    (record['restored'] === undefined || typeof record['restored'] === 'boolean')
  );
}

function stringify(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? 'run_python returned no result' : text;
  } catch {
    return 'run_python returned an unrenderable result';
  }
}
