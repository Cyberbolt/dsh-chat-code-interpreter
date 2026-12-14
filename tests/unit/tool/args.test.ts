import { describe, expect, it } from 'vitest';
import { parseRunArgs } from '../../../src/tool/args.js';
import { MAX_CODE_CHARS } from '../../../src/core/limits.js';

describe('parseRunArgs', () => {
  it('accepts the minimal arguments', () => {
    expect(parseRunArgs({ code: '1 + 1' })).toEqual({ code: '1 + 1' });
  });

  it('accepts and normalizes optional arguments', () => {
    expect(parseRunArgs({ code: 'x', save_as: 'lib', reset: true })).toEqual({
      code: 'x',
      saveAs: 'lib',
      reset: true,
    });
    expect(parseRunArgs({ code: 'x', reset: false })).toEqual({ code: 'x' });
  });

  it('rejects non-object arguments', () => {
    expect(() => parseRunArgs(null)).toThrow(/object argument/u);
    expect(() => parseRunArgs('code')).toThrow(/object argument/u);
    expect(() => parseRunArgs([])).toThrow(/object argument/u);
  });

  it('rejects unknown keys', () => {
    expect(() => parseRunArgs({ code: 'x', files: [] })).toThrow(/does not accept/u);
  });

  it('rejects an empty or oversized code string', () => {
    expect(() => parseRunArgs({})).toThrow(/non-empty "code"/u);
    expect(() => parseRunArgs({ code: 42 })).toThrow(/non-empty "code"/u);
    expect(() => parseRunArgs({ code: 'a'.repeat(MAX_CODE_CHARS + 1) })).toThrow(/at most/u);
  });

  it('rejects module names that are not Python identifiers', () => {
    for (const saveAs of [
      '../lib',
      'a/b',
      '1lib',
      'lib.py',
      'lib-py',
      'lib py',
      '',
      'a'.repeat(65),
    ]) {
      expect(() => parseRunArgs({ code: 'x', save_as: saveAs })).toThrow(/module name/u);
    }
  });

  it('rejects a non-boolean reset', () => {
    expect(() => parseRunArgs({ code: 'x', reset: 'yes' })).toThrow(/boolean/u);
  });
});
