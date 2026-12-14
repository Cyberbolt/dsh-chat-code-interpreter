/**
 * Fixed limits and contract constants shared by the tool description, the
 * sandbox configuration, and the draft rules. Every model-facing promise is
 * generated from these values, so the description cannot drift from the
 * implementation without a test failing.
 * @module dsh-chat-code-interpreter/limits
 */

/** Model-facing tool name. */
export const RUN_PYTHON = 'run_python';

/** Plugin slug used for cache paths and diagnostics. */
export const PLUGIN_SLUG = 'dsh-chat-code-interpreter';

/** Authoritative list of Monty's divergences from CPython. */
export const LIMITATIONS_URL = 'https://pydantic.dev/docs/monty/limitations/';

/** Maximum execution time of one feed, in seconds. The sandbox keeps its state when it fires. */
export const FEED_LIMIT_SECS = 30;

/** Hard per-turn protocol deadline; only a wedged worker reaches it. */
export const REQUEST_TIMEOUT_SECS = 60;

/** Memory limit of one interpreter session, in bytes. */
export const MAX_MEMORY_BYTES = 256_000_000;

/** Cumulative sandbox sleep budget per session, in seconds. */
export const MAX_TOTAL_SLEEP_SECS = 5;

/** Maximum Python recursion depth inside the sandbox. */
export const MAX_RECURSION_DEPTH = 1000;

/** Worker processes the pool may run at once. */
export const MAX_PROCESSES = 6;

/** Seconds a checkout waits for a free worker before failing. */
export const CHECKOUT_TIMEOUT_SECS = 20;

/** Live interpreter sessions kept warm at once; beyond this the least recently used idle one hibernates. */
export const MAX_LIVE_SESSIONS = 4;

/** Largest hibernation snapshot written for one session, in bytes. */
export const MAX_SNAPSHOT_BYTES = 67_108_864;

/** Total bytes of hibernation snapshots kept in the cache, across sessions. */
export const MAX_SNAPSHOT_TOTAL_BYTES = 268_435_456;

/** Age at which an unclaimed hibernation snapshot is swept, in milliseconds. */
export const SNAPSHOT_TTL_MS = 604_800_000;

/** Age at which an abandoned temporary snapshot write is swept, in milliseconds. */
export const SNAPSHOT_TMP_STALE_MS = 3_600_000;

/** Bound on taking one session's dump before hibernation is abandoned, in milliseconds. */
export const SNAPSHOT_DUMP_TIMEOUT_MS = 5_000;

/** Cooperative tool deadline exposed to the tool-call timeout policy. */
export const TOOL_TIMEOUT_MS = 45_000;

/** Maximum characters accepted in one `code` argument. */
export const MAX_CODE_CHARS = 131_072;

/** Maximum characters accepted in one draft module name. */
export const MAX_MODULE_NAME_CHARS = 64;

/** A draft name is a plain Python module identifier, never a path. */
export const MODULE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** Maximum number of draft modules kept per session. */
export const MAX_DRAFTS = 32;

/** Maximum total source bytes across draft modules of one session. */
export const MAX_DRAFT_BYTES = 1_048_576;

/** Captured stdout characters included in one result. */
export const STDOUT_LIMIT_CHARS = 8_192;

/** Captured stderr characters included in one result. */
export const STDERR_LIMIT_CHARS = 4_096;

/** Characters of the rendered trailing value included in one result. */
export const VALUE_LIMIT_CHARS = 8_192;

/** Characters of a Python traceback included in one result. */
export const TRACEBACK_LIMIT_CHARS = 8_192;

/** Staging directories older than this are swept when the plugin activates. */
export const STAGING_STALE_MS = 3_600_000;

/** Bytes sandboxed code may write through the overlay mount in one feed. */
export const MOUNT_WRITE_BYTES_LIMIT = 1_048_576;

/** Virtual path of the private scratch directory mounted for every feed. */
export const WORK_DIR = '/work';

/** Script name used for tracebacks and `__file__`. */
export const SCRIPT_NAME = 'main.py';
