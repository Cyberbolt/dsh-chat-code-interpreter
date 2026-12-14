/**
 * Runtime compatibility checks against the real DSH packages installed as
 * devDependencies.
 *
 * The checks run against whatever version is installed, so the CI job that
 * installs the newest published DSH exercises them against the future Host
 * without changing this file. See `docs/COMPATIBILITY.md`.
 * @module dsh-chat-code-interpreter/tests/compat-host
 */

import { afterEach, describe, expect, it } from 'vitest';
import { dshPath as hostDshPath } from '@deepseek-ai/dsh-home-paths';
import { assertSupportedJsonSchema, projectToolSchema } from '@deepseek-ai/dsh-tools';
import { dshCachePath } from '../../src/dsh/paths.js';
import { RUN_PYTHON_OUTPUT_SCHEMA, RUN_PYTHON_PARAMETERS } from '../../src/tool/schema.js';

const originalDshHome = process.env['DSH_HOME'];

afterEach(() => {
  if (originalDshHome === undefined) delete process.env['DSH_HOME'];
  else process.env['DSH_HOME'] = originalDshHome;
});

/** The smallest definition that satisfies the Host's projectable tool shape. */
const PROJECTABLE = {
  name: 'run_python',
  description: 'compatibility fixture',
  parameters: RUN_PYTHON_PARAMETERS,
  output: {
    schema: RUN_PYTHON_OUTPUT_SCHEMA,
    render: () => [],
  },
  execute: async () => undefined,
};

describe('Host schema contract', () => {
  it('accepts the parameter and output schemas', () => {
    expect(() => assertSupportedJsonSchema(RUN_PYTHON_PARAMETERS)).not.toThrow();
    expect(() => assertSupportedJsonSchema(RUN_PYTHON_OUTPUT_SCHEMA)).not.toThrow();
  });

  it('projects run_python into the model-facing schema', () => {
    const projected = projectToolSchema(PROJECTABLE, true);
    expect(projected.name).toBe('run_python');
    expect(projected.parameters).toMatchObject({ type: 'object', required: ['code'] });
  });
});

describe('Host home path contract', () => {
  it('resolves the cache directory exactly like the Host helper', () => {
    const cases: Array<string | undefined> = [
      undefined,
      '',
      '   ',
      '~/custom-dsh',
      './relative-dsh',
      '/tmp/absolute-dsh',
    ];
    for (const value of cases) {
      if (value === undefined) delete process.env['DSH_HOME'];
      else process.env['DSH_HOME'] = value;
      expect(dshCachePath('dsh-chat-code-interpreter', 'staging')).toBe(
        hostDshPath('cache', 'dsh-chat-code-interpreter', 'staging'),
      );
    }
  });
});
