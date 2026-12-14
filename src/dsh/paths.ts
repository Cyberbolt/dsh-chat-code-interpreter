/**
 * Local mirror of the Harness home resolution this plugin needs for its
 * derived caches.
 *
 * `@deepseek-ai/dsh-home-paths` is a pure helper package, but importing it
 * would make a published plugin resolve a second copy at install time. The
 * plugin only needs the `cache` category, so the rules are mirrored here:
 * an explicit path is not used, `$DSH_HOME` wins when it is non-blank, and the
 * fallback is `~/.dsh`. `tests/compat` compares this behavior with the Host
 * helper, so a future change in the Host's home rules fails the test instead
 * of silently writing to a different directory.
 * @module dsh-chat-code-interpreter/dsh-paths
 */

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** Directory name for the default Harness home under the OS home. */
const DSH_HOME_DIR_NAME = '.dsh';

/** Environment variable that overrides the default Harness home. */
const DSH_HOME_ENV = 'DSH_HOME';

/**
 * Expand the tilde prefixes the Harness helper supports.
 * @param path - configured path that may begin with `~`, `~/`, or `~\`.
 * @returns the expanded path, or the original value when no prefix matches.
 */
function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2));
  return path;
}

/**
 * Resolve the Harness home with the Host's precedence.
 * @param env - environment to read `$DSH_HOME` from; a blank value is unset.
 * @returns the normalized absolute home path.
 */
export function dshHome(env: Record<string, string | undefined> = process.env): string {
  const configured = env[DSH_HOME_ENV];
  const selected =
    configured !== undefined && configured.trim().length > 0
      ? configured
      : join(homedir(), DSH_HOME_DIR_NAME);
  return resolve(expandHome(selected));
}

/**
 * Join path segments onto the Harness `cache` category without creating it.
 * @param segments - path segments appended after `<home>/cache`.
 * @returns the normalized absolute cache path.
 */
export function dshCachePath(...segments: string[]): string {
  return join(dshHome(), 'cache', ...segments);
}
