/**
 * The model-facing contract of `run_python`.
 *
 * Only the contract is static: what the tool does, what it cannot reach, how
 * long a call may run, the failure policy for Monty's CPython subset, and how
 * drafts work. Detailed per-builtin divergences stay behind the limitations
 * link because Monty ships a release most months, while the model can read
 * the current page with its web tools.
 * @module dsh-chat-code-interpreter/description
 */

import { FEED_LIMIT_SECS, LIMITATIONS_URL } from './limits.js';

/** Static tool description sent to the model on every request. */
export const RUN_PYTHON_DESCRIPTION = [
  'Runs Python in an isolated sandbox and returns the value of the last expression, with captured `print` output. Variables, functions and imported modules persist across calls in this session; `reset: true` starts a fresh session first.',
  `Use it for exact arithmetic, dates, statistics, format conversion and checking algorithms. It has no network, no host files, no shell and no third-party packages; the only filesystem is a private scratch directory at \`/work\` (the working directory), rebuilt for every call from modules saved with \`save_as\`. A call is limited to ${FEED_LIMIT_SECS} seconds; a timeout keeps the session and its variables.`,
  `Monty implements a subset of CPython 3.15: unsupported constructs raise \`NotImplementedError\`, missing modules raise \`ModuleNotFoundError\`, and some builtins diverge silently (eager \`enumerate\`/\`zip\`/\`reversed\`, limited dunder dispatch). Rewrite the construct instead of retrying; details: ${LIMITATIONS_URL}`,
  "`save_as` records this code as `/work/<name>.py` for later calls (the same name replaces it). A module is imported once per session: after saving a new version use `reset: true` or `exec(open('/work/<name>.py').read())`. Files written directly last only for the current call.",
].join('\n\n');
