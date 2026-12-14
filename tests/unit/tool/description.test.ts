import { describe, expect, it } from 'vitest';
import { RUN_PYTHON_DESCRIPTION } from '../../../src/tool/description.js';
import { FEED_LIMIT_SECS, LIMITATIONS_URL, MAX_LIVE_SESSIONS } from '../../../src/core/limits.js';

describe('RUN_PYTHON_DESCRIPTION', () => {
  it('states the execution limit, sandbox boundary, drafts and failure policy', () => {
    expect(RUN_PYTHON_DESCRIPTION).toContain(`${FEED_LIMIT_SECS} seconds`);
    expect(RUN_PYTHON_DESCRIPTION).toContain('/work');
    expect(RUN_PYTHON_DESCRIPTION).toContain('save_as');
    expect(RUN_PYTHON_DESCRIPTION).toContain(LIMITATIONS_URL);
    expect(RUN_PYTHON_DESCRIPTION).toContain('NotImplementedError');
    expect(RUN_PYTHON_DESCRIPTION).toContain('ModuleNotFoundError');
    expect(RUN_PYTHON_DESCRIPTION).toContain('reset: true');
  });

  it('states the interpreter pool cap and hibernation behaviour', () => {
    expect(RUN_PYTHON_DESCRIPTION).toContain(String(MAX_LIVE_SESSIONS));
    expect(RUN_PYTHON_DESCRIPTION).toContain('hibernated');
    expect(RUN_PYTHON_DESCRIPTION).toContain('restore can fail');
    expect(RUN_PYTHON_DESCRIPTION).toContain('a fork');
  });

  it('stays small enough to load on every chat request', () => {
    expect(RUN_PYTHON_DESCRIPTION.length).toBeLessThan(2_000);
  });
});
