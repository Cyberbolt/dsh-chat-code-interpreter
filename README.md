# dsh-chat-code-interpreter

A sandboxed Python interpreter for **DeepSeek Harness Chat mode**, built on
[Pydantic Monty](https://github.com/pydantic/monty). It gives chat agents one
tool, `run_python`, without giving them files, a shell or the network.

The bundle overrides the shipped `chat` agent preset and mounts one extra
plugin there. Every other preset, the workspace and the host tools are
unchanged.

## What the model gets

`run_python` evaluates a snippet in a Monty worker and returns the value of its
trailing expression plus captured `print` output.

| Capability      | Behaviour                                                                                                                                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Persistence     | Variables, functions and imports survive across calls in one session. When a fifth session needs an interpreter, the least recently used idle one hibernates to the Harness cache and is restored on its next call. `reset: true` starts a fresh session. |
| Files           | A private scratch directory mounted at `/work` (also the working directory). It is rebuilt before every call from modules saved with `save_as`; direct writes last only for that call.                                                                    |
| Execution limit | 30 seconds per call. A timeout fails the call but keeps the session and its variables.                                                                                                                                                                    |
| Memory          | 256 MB per session, 5 seconds of cumulative sandbox sleep.                                                                                                                                                                                                |
| Isolation       | No network, no host files, no environment variables, no shell, no third-party packages, no FFI.                                                                                                                                                           |
| Failures        | Python exceptions are tool results with a traceback; the turn continues. Only interpreter infrastructure failures fail the tool call.                                                                                                                     |
| Values          | Printed in Python-like form: tuples keep `(...)`, sets `{...}`, large ints stay unquoted.                                                                                                                                                                 |

Monty implements a **subset of CPython 3.15**: supported constructs behave like
3.15, unsupported ones raise `NotImplementedError`, missing modules raise
`ModuleNotFoundError`, and a few builtins diverge silently. The tool description
tells the model to rewrite the construct and points at
<https://pydantic.dev/docs/monty/limitations/> for the current list. No separate
SKILL is mounted: the chat preset has no skill tool, and the whole contract fits
in the description.

### Drafts

`save_as` turns a call's source into a module for later calls:

1. `run_python(code="VALUE = 41", save_as="lib")` records the source.
2. The next call can `import lib` and read `lib.VALUE`.

Drafts are **derived from the session log**, not from a hidden directory: the
plugin folds committed `tool/call` events. Consequently:

- a fork inherits the drafts of the history it copied, and both branches evolve
  independently afterwards;
- a resumed session rebuilds its drafts after a restart;
- compaction and the tool-result pruner never touch `tool/call`, so drafts stay
  exact;
- nothing is written to the workspace; the only hidden state is the
  hibernation snapshot described below.

A module is imported once per Monty session. After saving a new version, use
`reset: true` or `exec(open('/work/<name>.py').read())`; `reset` discards
variables, drafts remain. Re-saving an existing name updates the draft for
later calls and says so in the result; an import already executed in this
session keeps its earlier version.

### Hibernation

A chat session keeps one interpreter alive. Because several chats can run at
once, at most four interpreters stay warm: when a fifth session needs one, the
least recently used idle interpreter is serialized to an opaque Monty dump
under `$DSH_HOME/cache/dsh-chat-code-interpreter/snapshots/` and its worker is
closed. The next call in that session restores the dump before running, so
variables, imports and definitions come back; the result carries
`restored: true` and the model sees a one-line note.

- The dump is version-pinned opaque bytes. A dump that is corrupt, expired,
  larger than 64 MiB, written by an earlier Harness process, or rejected by
  Monty (for example after an upgrade) is deleted, and the call starts a fresh
  interpreter instead: `fresh: true`, variables gone, drafts still applied.
- Snapshots are capped at 64 MiB per session and 256 MiB in total (oldest
  pruned); files older than seven days, and abandoned temporary files, are
  swept when the plugin activates.
- Hibernation is process-local: a Harness restart, a plugin reload and a fork
  never inherit variables. Save anything that must outlive the process with
  `save_as`.

## Install

The bundle needs the plugin's own `node_modules` (the Monty platform package),
so install dependencies first:

```sh
pnpm install
pnpm check
```

Then add the checkout as a bundle:

- **Plugins** → **Add plugin** → the absolute path of this directory, or
- the `plugin_manager` tool with `install_bundle` and this directory as target.

Start a **new Chat session** afterwards: existing sessions keep the preset
revision they started with. No restart of DeepSeek Harness is normally needed.

Requirements: DeepSeek Harness `0.3.0-rc.1` with the Desktop or Web app bundle,
and Node.js 22.18+ (the bundled Electron runtime satisfies this). Monty ships
workers for macOS, Linux and Windows on x64/arm64.

## Upgrade notes

The shipped Chat preset is restated wholesale in [`cordis.patch.yml`](./cordis.patch.yml),
because the Loader replaces a targeted row's `config` instead of deep-merging
it. When DeepSeek Harness updates the Chat preset, mirror the change there.

`pnpm check:preset` compares this file with the running installation and fails
on drift. It skips when `DSH_INSTALL_DIR` is unset (for example in CI).

If the Chat preset was edited from the Web UI, that profile-level edit wins over
this bundle and the tool disappears from Chat; merge the interpreter row into
the profile patch or remove the override.

`@pydantic/monty` is pinned exactly, because the editor exposes its resource
limits and error classes. Re-run `pnpm check` when bumping it.

## Development

```sh
pnpm install
pnpm check          # build, typecheck, lint, format, tests, package + preset checks
pnpm test:unit      # pure logic
pnpm test:integration   # real Monty worker pool
```

While the bundle is installed from this directory, rebuild (`pnpm build`) and
ask the agent to run `dsh_reload` (or toggle the bundle in **Plugins**) to pick
up host changes; a new Chat session applies preset changes.

Source layout:

| Path                  | Role                                                                 |
| --------------------- | -------------------------------------------------------------------- |
| `src/index.ts`        | Bundle entry: plugin metadata and `apply`                            |
| `src/plugin.ts`       | Composition root: build the runtime, register the tool, tear down    |
| `src/core/`           | Shared contracts, limits, text helpers, abort handling               |
| `src/tool/`           | `run_python` definition, argument validation, description, rendering |
| `src/runtime/`        | One call: fold drafts, stage them, feed, assemble; staging cleanup   |
| `src/drafts/`         | Session-log draft fold and per-session cursor                        |
| `src/sandbox/`        | Monty pool, hibernation snapshots, loader, error classification      |
| `scripts/check-*.mjs` | Static package and preset checks                                     |

Imports only point downward: `core` is the shared kernel; `drafts` and
`sandbox` may import `core`; `runtime` may import `core` and `drafts`; `tool`
may import `core` and `runtime`; `plugin.ts` wires everything and `index.ts`
imports only `plugin.ts`. ESLint enforces the matrix.

The compiled output imports only `@pydantic/monty` and
`@deepseek-ai/dsh-home-paths`; every DeepSeek Harness import is type-only, so a
published install cannot break `instanceof` checks through duplicate Harness
modules.

## Security model

Monty is a language-level sandbox with no ambient authority. The plugin exposes
no mounts other than the per-call overlay directory, no host functions, no
modules and no network. The overlay discards sandbox writes at the end of each
feed, so only `save_as` (a module name chosen by the model, a path generated by
the plugin) leaves a trace — in the session log, not on disk.

Hibernation is the only interpreter state written outside the session log: an
opaque Monty dump under the Harness cache, never the workspace. Snapshot files
are `0600` inside a `0700` directory and carry a format version, a size, a
SHA-256 checksum and the writing process identity; they are deleted when the
session is released or the plugin unloads, and leftovers from a killed process
are rejected and swept after seven days. A checksum proves integrity, not
authenticity: the cache belongs to the same user as the plugin.

The staging directory lives under `$DSH_HOME/cache/dsh-chat-code-interpreter/`
and is deleted after every call; stale directories from a crashed process are
removed when the plugin activates.

## Limits and known behaviour

- One interpreter per chat session; four stay warm. Beyond that, the least
  recently used idle interpreter hibernates, and its variables come back on the
  next call. Only idle interpreters hibernate, so several sessions calling at
  once can keep up to six alive (the worker-pool cap); the four-session figure
  bounds warm sessions, not concurrent calls.
- Hibernation is best effort: a snapshot is dropped, losing that session's
  variables, when the state exceeds 64 MiB, the dump fails or times out, the
  file is older than seven days, or the writing process or Monty version
  differs. The next call then reports `fresh: true`; drafts are unaffected.
- Reloading the plugin (HMR) also resets interpreter variables but not drafts.
- At most 32 draft modules and 1 MB of draft source per session; code is capped
  at 128 KB per call.
- Captured output and values are truncated with an explicit marker.
- Guest modules shadow standard-library modules only for non-builtin names;
  choose a name that is not a standard-library module.

## Uninstall

Remove the bundle from **Plugins**. The Chat preset falls back to the shipped
definition, no session events were added, and the only residual files are
staging directories and expired hibernation snapshots under the Harness cache
(removed on the next activation or deletable at any time).

## License

MIT. See [`LICENSE`](./LICENSE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
