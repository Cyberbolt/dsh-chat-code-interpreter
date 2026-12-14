/**
 * Small text helpers shared by the result renderers.
 * @module dsh-chat-code-interpreter/text
 */

/**
 * Keep at most `limit` characters, preserving both ends of the text.
 * @param text - source text.
 * @param limit - maximum characters of the result.
 * @returns the text unchanged when it fits, otherwise a head/tail excerpt.
 */
export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const marker = `\n… (${text.length} characters truncated) …\n`;
  if (limit <= marker.length + 2) return text.slice(0, limit);
  const keep = limit - marker.length;
  const head = Math.ceil(keep * 0.7);
  const tail = keep - head;
  const suffix = tail > 0 ? `${marker}${text.slice(-tail)}` : marker;
  return `${text.slice(0, head)}${suffix}`;
}

/**
 * Describe an unknown value without throwing.
 * @param error - any caught value.
 * @returns a human-readable message.
 */
export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
