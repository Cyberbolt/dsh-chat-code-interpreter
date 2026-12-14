import { describe, expect, it } from 'vitest';
import { classifySandboxError } from '../../../src/sandbox/errors.js';

class MontyRuntimeError extends Error {
  readonly exception: { typeName: string; message: string };

  constructor(typeName: string, message: string) {
    super(message);
    this.exception = { typeName, message };
  }

  display(): string {
    return `Traceback (most recent call last):\n  File "<python-input-0>", line 1\n${this.exception.typeName}: ${this.exception.message}`;
  }
}

class MontySyntaxError extends Error {
  readonly exception = { typeName: 'SyntaxError', message: 'invalid syntax' };

  display(): string {
    return 'File "<python-input-0>", line 1\nSyntaxError: invalid syntax';
  }
}

class MontyCrashedError extends Error {}

describe('classifySandboxError', () => {
  it('turns a runtime exception into a Python failure with its traceback', () => {
    const failure = classifySandboxError(
      new MontyRuntimeError('ZeroDivisionError', 'division by zero'),
    );
    expect(failure).toMatchObject({ kind: 'python', errorType: 'ZeroDivisionError' });
    if (failure.kind !== 'python') throw new Error('expected a Python failure');
    expect(failure.traceback).toContain('ZeroDivisionError: division by zero');
    expect(failure.hint).toBe('');
  });

  it('maps a syntax error', () => {
    const failure = classifySandboxError(new MontySyntaxError('invalid syntax'));
    expect(failure).toMatchObject({ kind: 'python', errorType: 'SyntaxError' });
  });

  it('adds prescriptions for known failures', () => {
    const notImplemented = classifySandboxError(
      new MontyRuntimeError('NotImplementedError', 'unsupported'),
    );
    if (notImplemented.kind !== 'python') throw new Error('expected a Python failure');
    expect(notImplemented.hint).toContain('CPython 3.15');

    const module = classifySandboxError(new MontyRuntimeError('ModuleNotFoundError', 'no module'));
    if (module.kind !== 'python') throw new Error('expected a Python failure');
    expect(module.hint).toContain('limitations');

    const permission = classifySandboxError(
      new MontyRuntimeError('PermissionError', 'Permission denied'),
    );
    if (permission.kind !== 'python') throw new Error('expected a Python failure');
    expect(permission.hint).toContain('/work');

    const timeout = classifySandboxError(
      new MontyRuntimeError('TimeoutError', 'feed time limit exceeded: 1.0s > 1s'),
    );
    if (timeout.kind !== 'python') throw new Error('expected a Python failure');
    expect(timeout.hint).toContain('30 s');

    const memory = classifySandboxError(
      new MontyRuntimeError('MemoryError', 'memory limit exceeded'),
    );
    if (memory.kind !== 'python') throw new Error('expected a Python failure');
    expect(memory.hint).toContain('256 MB');
  });

  it('treats worker loss as an infrastructure failure', () => {
    expect(classifySandboxError(new MontyCrashedError('worker died'))).toMatchObject({
      kind: 'infrastructure',
    });
    expect(classifySandboxError(new Error('socket closed'))).toMatchObject({
      kind: 'infrastructure',
    });
  });
});
