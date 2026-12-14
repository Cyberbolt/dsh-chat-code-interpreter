/**
 * Cancellation helpers shared by the runtime and the sandbox host.
 * @module dsh-chat-code-interpreter/abort
 */

/**
 * The value to throw when a call is cancelled.
 * @param signal - aborted caller signal.
 * @returns the caller's reason, or an `AbortError`.
 */
export function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

/**
 * Settle like `promise`, but reject as soon as the signal aborts.
 *
 * The sandbox feed cannot be interrupted from JavaScript, so the abandoned
 * promise is contained here; the caller discards the interpreter session.
 * @param promise - in-flight operation.
 * @param signal - caller-owned cancellation.
 * @returns the operation's result.
 */
export async function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => {});
    throw abortReason(signal);
  }
  return await new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      promise.catch(() => {});
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}
