/**
 * Bounded capture of sandbox `print` output.
 * @module dsh-chat-code-interpreter/collector
 */

import type { CollectedOutput, PrintSink, PrintStream } from '../core/contracts.js';

/** One collector instance bound to a single feed. */
export interface OutputCollector {
  /** Print callback handed to the sandbox. */
  readonly sink: PrintSink;
  /**
   * Read the captured output.
   * @returns captured text per stream and whether anything was dropped.
   */
  result(): CollectedOutput;
}

/**
 * Create a bounded collector. The sink never throws: a print callback that
 * throws would poison the interpreter session.
 * @param stdoutLimit - maximum stdout characters.
 * @param stderrLimit - maximum stderr characters.
 * @returns the collector and its print sink.
 */
export function createOutputCollector(stdoutLimit: number, stderrLimit: number): OutputCollector {
  const buffers: Record<PrintStream, string[]> = { stdout: [], stderr: [] };
  const sizes: Record<PrintStream, number> = { stdout: 0, stderr: 0 };
  let truncated = false;

  const sink: PrintSink = (stream, text) => {
    if (text.length === 0) return;
    const limit = stream === 'stdout' ? stdoutLimit : stderrLimit;
    const remaining = limit - sizes[stream];
    if (remaining <= 0) {
      truncated = true;
      return;
    }
    const chunk = text.length <= remaining ? text : text.slice(0, remaining);
    buffers[stream].push(chunk);
    sizes[stream] += chunk.length;
    if (chunk.length < text.length) truncated = true;
  };

  return {
    sink,
    result: () => ({
      stdout: buffers.stdout.join(''),
      stderr: buffers.stderr.join(''),
      truncated,
    }),
  };
}
