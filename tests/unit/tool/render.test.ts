import { describe, expect, it } from 'vitest';
import type { RunPythonOutput } from '../../../src/core/contracts.js';
import { renderRunOutput } from '../../../src/tool/render.js';

function output(overrides: Partial<RunPythonOutput> = {}): RunPythonOutput {
  return {
    ok: true,
    stdout: '',
    stderr: '',
    value: '',
    traceback: '',
    error_type: '',
    hint: '',
    drafts: [],
    saved: '',
    reset: false,
    fresh: false,
    restored: false,
    ...overrides,
  };
}

describe('renderRunOutput', () => {
  it('renders prints and a value', () => {
    const text = renderRunOutput(output({ stdout: 'hello\n', value: '42' }))[0]?.text ?? '';
    expect(text).toBe('hello\n\n=> 42');
  });

  it('renders stderr', () => {
    const text = renderRunOutput(output({ stderr: 'warn\n', value: '1' }))[0]?.text ?? '';
    expect(text).toContain('[stderr]\nwarn');
  });

  it('renders an empty result explicitly', () => {
    expect(renderRunOutput(output())[0]?.text).toBe('(no output)');
  });

  it('renders a traceback with its prescription', () => {
    const text =
      renderRunOutput(
        output({
          ok: false,
          traceback: 'Traceback\nZeroDivisionError: division by zero',
          error_type: 'ZeroDivisionError',
          hint: 'fix it',
        }),
      )[0]?.text ?? '';
    expect(text).toContain('Traceback');
    expect(text).toContain('ZeroDivisionError: division by zero');
    expect(text).toContain('fix it');
    expect(text).toContain('Session and variables were kept');
  });

  it('leads with the exception line of a Python failure', () => {
    const text =
      renderRunOutput(
        output({
          ok: false,
          traceback: [
            'Traceback (most recent call last):',
            '  File "<python-input-0>", line 1, in <module>',
            'ZeroDivisionError: division by zero',
          ].join('\n'),
          error_type: 'ZeroDivisionError',
        }),
      )[0]?.text ?? '';
    expect(text.startsWith('ZeroDivisionError: division by zero')).toBe(true);
  });

  it('notes a lost session but not an explicit reset', () => {
    expect(renderRunOutput(output({ fresh: true }))[0]?.text).toContain(
      'fresh interpreter session',
    );
    expect(renderRunOutput(output({ fresh: true, reset: true }))[0]?.text).not.toContain(
      'fresh interpreter session',
    );
  });

  it('notes a restored hibernation but not an explicit reset', () => {
    expect(renderRunOutput(output({ restored: true }))[0]?.text).toContain(
      'restored from hibernation',
    );
    expect(renderRunOutput(output({ restored: true, reset: true }))[0]?.text).not.toContain(
      'restored from hibernation',
    );
  });

  it('renders a result stored before hibernation existed', () => {
    const legacy: Record<string, unknown> = { ...output({ value: '1' }) };
    delete legacy['restored'];
    expect(renderRunOutput(legacy)[0]?.text).toBe('=> 1');
  });

  it('describes a new module as recorded', () => {
    const text =
      renderRunOutput(
        output({
          drafts: ['utils'],
          saved: 'lib',
        }),
      )[0]?.text ?? '';
    expect(text).toContain('Drafts: utils');
    expect(text).toContain('Recorded /work/lib.py; available to later calls.');
  });

  it('describes replacing an existing module and the import cache', () => {
    const text =
      renderRunOutput(
        output({
          drafts: ['lib', 'utils'],
          saved: 'lib',
        }),
      )[0]?.text ?? '';
    expect(text).toContain('Updated /work/lib.py');
    expect(text).toContain('keeps its earlier version');
  });

  it('falls back for a malformed value', () => {
    expect(renderRunOutput({ nope: true })[0]?.text).toBe('{"nope":true}');
  });
});
