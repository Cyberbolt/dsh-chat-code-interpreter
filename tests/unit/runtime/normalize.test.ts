import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { renderValue } from '../../../src/runtime/normalize.js';

describe('renderValue', () => {
  it('describes scalars as JSON', () => {
    expect(renderValue(null, 100).text).toBe('null');
    expect(renderValue(undefined, 100).text).toBe('null');
    expect(renderValue(42, 100).text).toBe('42');
    expect(renderValue(true, 100).text).toBe('true');
    expect(renderValue('hi', 100).text).toBe('"hi"');
    expect(renderValue(2n ** 80n, 100).text).toBe('1208925819614629174706176');
  });

  it('describes maps and sets', () => {
    expect(
      renderValue(
        new Map<unknown, unknown>([
          ['a', 1],
          [2, 'b'],
        ]),
        100,
      ).text,
    ).toBe('{"a": 1, "2": "b"}');
    expect(renderValue(new Set([1, 2]), 100).text).toBe('{1, 2}');
    expect(renderValue(new Set(), 100).text).toBe('set()');
  });

  it('describes tuples returned as arrays', () => {
    const tuple: unknown[] = [1, 'b'];
    Object.defineProperty(tuple, '__tuple__', { value: true, enumerable: false });
    expect(renderValue(tuple, 100).text).toBe('(1, "b")');
    const single: unknown[] = ['only'];
    Object.defineProperty(single, '__tuple__', { value: true, enumerable: false });
    expect(renderValue(single, 100).text).toBe('("only",)');
  });

  it('describes bytes as base64', () => {
    expect(renderValue(Buffer.from('abc'), 200).text).toBe(
      '{"__monty_type__":"bytes","base64":"YWJj"}',
    );
  });

  it('describes sandbox instances', () => {
    class MontyClassProxy {
      readonly name = 'Point';
      readonly attributes = { x: 1, y: 2 };
    }
    expect(renderValue(new MontyClassProxy(), 200).text).toBe(
      '{"__monty_type__":"Instance","name":"Point","attributes":{"x": 1, "y": 2}}',
    );
  });

  it('describes marker objects as plain JSON', () => {
    expect(renderValue({ __monty_type__: 'Decimal', value: '1.20' }, 200).text).toBe(
      '{"__monty_type__": "Decimal", "value": "1.20"}',
    );
  });

  it('bounds deep and wide values', () => {
    let deep: unknown = 0;
    for (let index = 0; index < 60; index += 1) deep = [deep];
    const deepValue = renderValue(deep, 10_000);
    expect(deepValue.truncated).toBe(true);
    expect(deepValue.text).toContain('…');

    const wide = Array.from({ length: 20_000 }, (_, index) => index);
    const wideValue = renderValue(wide, 1_000);
    expect(wideValue.truncated).toBe(true);
    expect(wideValue.text.length).toBeLessThanOrEqual(1_000);
  });
});
