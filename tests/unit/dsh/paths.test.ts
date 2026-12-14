import { afterEach, describe, expect, it } from 'vitest';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { dshCachePath, dshHome } from '../../../src/dsh/paths.js';

const original = process.env['DSH_HOME'];

afterEach(() => {
  if (original === undefined) delete process.env['DSH_HOME'];
  else process.env['DSH_HOME'] = original;
});

describe('dshHome', () => {
  it('falls back to ~/.dsh when DSH_HOME is unset', () => {
    delete process.env['DSH_HOME'];
    expect(dshHome()).toBe(resolve(join(homedir(), '.dsh')));
  });

  it('reads DSH_HOME', () => {
    process.env['DSH_HOME'] = '/tmp/custom-harness-home';
    expect(dshHome()).toBe('/tmp/custom-harness-home');
  });

  it('treats a blank DSH_HOME as unset', () => {
    process.env['DSH_HOME'] = '   ';
    expect(dshHome()).toBe(resolve(join(homedir(), '.dsh')));
  });

  it('expands a tilde prefix', () => {
    process.env['DSH_HOME'] = '~/custom-dsh';
    expect(dshHome()).toBe(join(homedir(), 'custom-dsh'));
  });

  it('resolves a relative DSH_HOME against the working directory', () => {
    process.env['DSH_HOME'] = './relative-dsh';
    expect(dshHome()).toBe(resolve('./relative-dsh'));
  });
});

describe('dshCachePath', () => {
  it('joins the cache category', () => {
    process.env['DSH_HOME'] = '/tmp/custom-harness-home';
    expect(dshCachePath('plugin', 'staging')).toBe('/tmp/custom-harness-home/cache/plugin/staging');
  });
});
