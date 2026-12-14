/**
 * Convert Monty's converted JavaScript values into bounded, JSON-safe text.
 *
 * Monty returns `Map` for dicts, `Set` for sets, `BigInt` for large ints,
 * arrays with a non-enumerable `__tuple__` marker for tuples, `Buffer` for
 * bytes, and `MontyClassProxy` for sandbox-defined instances. None of those
 * survive `JSON.stringify` unchanged, so results are described explicitly.
 * @module dsh-chat-code-interpreter/normalize
 */

import { Buffer } from 'node:buffer';
import { clip } from '../core/text.js';

const MAX_NODES = 10_000;
const MAX_DEPTH = 32;

interface Budget {
  nodes: number;
  truncated: boolean;
}

/** Result of describing one trailing expression value. */
export interface RenderedValue {
  /** Bounded textual representation. */
  readonly text: string;
  /** Whether the value or its text was cut. */
  readonly truncated: boolean;
}

/**
 * Describe a converted sandbox value.
 * @param value - value returned by `feedRun`.
 * @param limit - maximum characters of the result.
 * @returns bounded text and whether anything was truncated.
 */
export function renderValue(value: unknown, limit: number): RenderedValue {
  const budget: Budget = { nodes: MAX_NODES, truncated: false };
  const text = describe(value, 0, budget);
  const clipped = clip(text, limit);
  return { text: clipped, truncated: budget.truncated || clipped !== text };
}

function describe(value: unknown, depth: number, budget: Budget): string {
  if (budget.nodes <= 0) return truncate(budget);
  budget.nodes -= 1;
  if (depth > MAX_DEPTH) return truncate(budget);
  if (value === null || value === undefined) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      return Number.isFinite(value) ? String(value) : 'null';
    case 'bigint':
      // Python prints an int as bare digits; quoting it would read as `str`.
      return value.toString();
    case 'string':
      return JSON.stringify(value);
    case 'object':
      return describeObject(value, depth, budget);
    default:
      return truncate(budget);
  }
}

function describeObject(value: object, depth: number, budget: Budget): string {
  if (Buffer.isBuffer(value)) {
    return JSON.stringify({ __monty_type__: 'bytes', base64: value.toString('base64') });
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => describe(item, depth + 1, budget));
    // Monty marks a tuple with a non-enumerable `__tuple__` on its array.
    if ((value as { __tuple__?: unknown }).__tuple__ === true) {
      return items.length === 1 ? `(${items[0]},)` : `(${items.join(', ')})`;
    }
    return `[${items.join(', ')}]`;
  }
  if (value instanceof Map) {
    const entries = [...value].map(
      ([key, item]) => `${JSON.stringify(String(key))}: ${describe(item, depth + 1, budget)}`,
    );
    return `{${entries.join(', ')}}`;
  }
  if (value instanceof Set) {
    const items = [...value].map((item) => describe(item, depth + 1, budget));
    // Python prints a set with braces and the empty set as `set()`.
    return items.length === 0 ? 'set()' : `{${items.join(', ')}}`;
  }
  if (isMontyClassProxy(value)) {
    return `{"__monty_type__":"Instance","name":${JSON.stringify(value.name)},"attributes":${describe(value.attributes, depth + 1, budget)}}`;
  }
  return describePlain(value, depth, budget);
}

function describePlain(value: object, depth: number, budget: Budget): string {
  const entries = Object.keys(value).map((key) => {
    const item = (value as Record<string, unknown>)[key];
    return `${JSON.stringify(key)}: ${describe(item, depth + 1, budget)}`;
  });
  return `{${entries.join(', ')}}`;
}

function truncate(budget: Budget): string {
  budget.truncated = true;
  return '…';
}

function isMontyClassProxy(
  value: object,
): value is { readonly name: string; readonly attributes: object } {
  const constructor = (value as { constructor?: { name?: string } }).constructor;
  if (constructor?.name !== 'MontyClassProxy') return false;
  const candidate = value as { name?: unknown; attributes?: unknown };
  return (
    typeof candidate.name === 'string' &&
    typeof candidate.attributes === 'object' &&
    candidate.attributes !== null
  );
}
