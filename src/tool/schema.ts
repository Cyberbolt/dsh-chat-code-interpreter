/**
 * Model-facing schema of `run_python`, separated from the tool definition so
 * the compatibility tests can hand it to the Host's schema validator without
 * constructing a runtime.
 * @module dsh-chat-code-interpreter/tool-schema
 */

import type { JsonSchemaNode } from '../dsh/contracts.js';

/** Object-rooted JSON Schema of the tool arguments. */
export const RUN_PYTHON_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    code: {
      type: 'string',
      description:
        "Python source. Its last expression's value is returned; print output is captured.",
    },
    save_as: {
      type: 'string',
      description:
        'Optional module name ([A-Za-z_][A-Za-z0-9_]*). Records this code as /work/<name>.py for later calls.',
    },
    reset: {
      type: 'boolean',
      description:
        'Start a fresh interpreter session first, discarding variables and imports (saved drafts remain).',
    },
  },
  required: ['code'],
};

/** JSON Schema of the canonical tool result, enforced by the Host. */
export const RUN_PYTHON_OUTPUT_SCHEMA: JsonSchemaNode = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    stdout: { type: 'string' },
    stderr: { type: 'string' },
    value: { type: 'string' },
    traceback: { type: 'string' },
    error_type: { type: 'string' },
    hint: { type: 'string' },
    drafts: { type: 'array', items: { type: 'string' } },
    saved: { type: 'string' },
    reset: { type: 'boolean' },
    fresh: { type: 'boolean' },
    restored: { type: 'boolean' },
  },
  required: [
    'ok',
    'stdout',
    'stderr',
    'value',
    'traceback',
    'error_type',
    'hint',
    'drafts',
    'saved',
    'reset',
    'fresh',
    'restored',
  ],
};
