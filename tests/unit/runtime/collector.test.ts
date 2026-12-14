import { describe, expect, it } from 'vitest';
import { createOutputCollector } from '../../../src/runtime/collector.js';

describe('createOutputCollector', () => {
  it('accumulates stdout and stderr', () => {
    const collector = createOutputCollector(100, 100);
    collector.sink('stdout', 'hello\n');
    collector.sink('stderr', 'warn\n');
    expect(collector.result()).toEqual({ stdout: 'hello\n', stderr: 'warn\n', truncated: false });
  });

  it('drops output beyond the limit and reports it', () => {
    const collector = createOutputCollector(4, 2);
    collector.sink('stdout', 'abcdef');
    collector.sink('stdout', 'more');
    collector.sink('stderr', 'xyz');
    expect(collector.result()).toEqual({ stdout: 'abcd', stderr: 'xy', truncated: true });
  });

  it('never throws on an empty chunk', () => {
    const collector = createOutputCollector(4, 4);
    expect(() => collector.sink('stdout', '')).not.toThrow();
    expect(collector.result().stdout).toBe('');
  });
});
