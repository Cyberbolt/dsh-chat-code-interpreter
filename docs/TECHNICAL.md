# Technical details

The user-facing overview lives in [README.md](../README.md) ([简体中文](../README.zh.md)).
This document keeps the implementation, security and maintenance details off the front page.

## What the model gets

`run_python` evaluates a snippet in a Monty worker and returns the value of its trailing
expression plus captured `print` output. The argument object accepts `code` (required),
`save_as` (an optional Python module name) and `reset` (an optional boolean).

- **Persistence** — Variables, functions and imports survive across calls in one session.
  When a fifth session needs an interpreter, the least recently used idle one hibernates to
  the Harness cache and is restored on its next call. `reset: true` starts a fresh session.
- **Files** — A private scratch directory mounted at `/work` (also the working directory).
  It is rebuilt before every call from modules saved with `save_as`; direct writes last only
  for that call.
- **Execution limit** — 30 seconds per call. A timeout fails the call but keeps the session
  and its variables.
- **Memory** — 256 MB per session, 5 seconds of cumulative sandbox sleep, recursion depth
  1000, at most 1 MB written through the overlay mount in one feed.
- **Isolation** — No network, no host files, no environment variables, no shell, no
  third-party packages, no FFI.
- **Failures** — Python exceptions are tool results with a traceback; the turn continues.
  Only interpreter infrastructure failures fail the tool call.
- **Values** — Printed in Python-like form: tuples keep `(...)`, sets `{...}`, large ints
  stay unquoted.

Monty implements a **subset of CPython 3.15**: supported constructs behave like 3.15,
unsupported ones raise `NotImplementedError`, missing modules raise `ModuleNotFoundError`,
and a few builtins diverge silently. The tool description tells the model to rewrite the
construct and points at <https://pydantic.dev/docs/monty/limitations/> for the current list.
No separate SKILL is mounted: the chat preset has no skill tool, and the whole contract fits
in the description.

## Conversation card (browser half)

The Web and Desktop transcripts do not show the generic JSON row: `client/client.js`
registers a card for the `run_python` wire name in the keyed `tool.call.toolview` slot.

- **Two rows, one package.** The Chat preset row installs the tool. A second, profile-level
  row (`chat-code-interpreter-ui`, `installTool: false`) exists only because the Web client
  discovers `dsh.client` browser halves from package-level Loader entries, while the preset's
  rows live in a detached preset tree. `src/index.ts` returns early for that row, so
  `run_python` stays Chat-only. Removing the row makes the card disappear; the tool keeps
  working.
- **No bundler, no Harness imports.** The browser half is a hand-written
  `window.__ModuleLoader__.load({ id, factory })` artifact that requests only `react` from
  the module table. It never loads a `@deepseek-ai/*` client package: the markup, row metrics
  and colors are reproduced from the host primitives and the theme tokens.
- **Built from the log, not from a new event.** The card reads the call arguments
  (`PartialArguments`, which also yields the streaming source while the model is still
  writing) and the recorded result text. `parseOutput()` recognizes the envelope
  `src/tool/render.ts` emits — including the pre-0.3 layout — so sessions recorded before
  this release get the same card without re-running anything.
- **Own Python highlighter.** A small linear tokenizer colors comments, strings, numbers,
  keywords, constants, `def`/`class` names, decorators and operators. Token colors are the
  theme's `--shiki-token-*` custom properties (light values on `:root`, dark overrides on the
  body), so highlighted source matches the markdown code blocks; every rule falls back to
  `--dsw-alias-*` tokens, and the file contains no literal color.
- **Fail-soft.** `apply` and the render model catch their own errors: a missing slot or an
  unexpected Host shape leaves the generic row in place instead of blanking the transcript.
- **Verification.** `tests/unit/client/card.test.ts` evaluates the shipped file with a React
  stub and the real renderer's output, covering preparing, dispatched, success, tool failure,
  Python failure, old-format and window-truncated calls. Live checks read the slot occupant
  through `cordis_inspect`.

## Drafts

`save_as` turns a call's source into a module for later calls:

1. `run_python(code="VALUE = 41", save_as="lib")` records the source.
2. The next call can `import lib` and read `lib.VALUE`.

Drafts are **derived from the session log**, not from a hidden directory: the plugin folds
committed `tool/call` events. Consequently:

- a fork inherits the drafts of the history it copied, and both branches evolve
  independently afterwards;
- a resumed session rebuilds its drafts after a restart;
- compaction and the tool-result pruner never touch `tool/call`, so drafts stay exact;
- nothing is written to the workspace; the only hidden state is the hibernation snapshot
  described below.

A module is imported once per Monty session. After saving a new version, use `reset: true`
or `exec(open('/work/<name>.py').read())`; `reset` discards variables, drafts remain.
Re-saving an existing name updates the draft for later calls and says so in the result; an
import already executed in this session keeps its earlier version.

Name and size rules: at most 32 draft modules and 1 MB of draft source per session; code is
capped at 128 KB per call; a module name is a plain Python identifier
(`[A-Za-z_][A-Za-z0-9_]*`) of at most 64 characters, never a path.

## Hibernation

A chat session keeps one interpreter alive. Because several chats can run at once, at most
four interpreters stay warm: when a fifth session needs one, the least recently used idle
interpreter is serialized to an opaque Monty dump under
`$DSH_HOME/cache/dsh-chat-code-interpreter/snapshots/` and its worker is closed. The next
call in that session restores the dump before running, so variables, imports and definitions
come back; the result carries `restored: true` and the model sees a one-line note.

- The dump is version-pinned opaque bytes. A dump that is corrupt, expired, larger than
  64 MiB, written by an earlier Harness process, or rejected by Monty (for example after an
  upgrade) is deleted, and the call starts a fresh interpreter instead: `fresh: true`,
  variables gone, drafts still applied.
- Snapshots are capped at 64 MiB per session and 256 MiB in total (oldest pruned); files
  older than seven days, and abandoned temporary files older than one hour, are swept when
  the plugin activates. Taking a dump is abandoned after 5 seconds.
- Hibernation is process-local: a Harness restart, a plugin reload and a fork never inherit
  variables. Save anything that must outlive the process with `save_as`.
- Only idle interpreters hibernate, so several sessions calling at once can keep up to six
  alive (the worker-pool cap); the four-session figure bounds warm sessions, not concurrent
  calls. A checkout waits up to 20 seconds for a free worker.

## Security model

Monty is a language-level sandbox with no ambient authority. The plugin exposes no mounts
other than the per-call overlay directory, no host functions, no modules and no network.
The overlay discards sandbox writes at the end of each feed, so only `save_as` (a module name
chosen by the model, a path generated by the plugin) leaves a trace — in the session log, not
on disk.

Hibernation is the only interpreter state written outside the session log: an opaque Monty
dump under the Harness cache, never the workspace. Snapshot files are `0600` inside a `0700`
directory and carry a format version, a size, a SHA-256 checksum and the writing process
identity; they are deleted when the session is released or the plugin unloads, and leftovers
from a killed process are rejected and swept after seven days. A checksum proves integrity,
not authenticity: the cache belongs to the same user as the plugin.

The staging directory lives under `$DSH_HOME/cache/dsh-chat-code-interpreter/` and is
deleted after every call; stale directories from a crashed process are removed when the
plugin activates.

## Limits and known behaviour

- One interpreter per chat session; four stay warm. Beyond that, the least recently used
  idle interpreter hibernates, and its variables come back on the next call.
- Hibernation is best effort: a snapshot is dropped, losing that session's variables, when
  the state exceeds 64 MiB, the dump fails or times out, the file is older than seven days,
  or the writing process or Monty version differs. The next call then reports
  `fresh: true`; drafts are unaffected.
- Reloading the plugin (HMR) also resets interpreter variables but not drafts.
- Protocol and tool deadlines: 60 seconds for a wedged worker, 45 seconds for the tool,
  30 seconds for one feed.
- Captured output and values are truncated with an explicit marker: 8192 characters of
  stdout, 4096 of stderr, 8192 of the rendered value and 8192 of a traceback.
- Guest modules shadow standard-library modules only for non-builtin names; choose a name
  that is not a standard-library module.

## Upgrade notes

The shipped Chat preset is restated wholesale in
[`cordis.patch.yml`](../cordis.patch.yml), because the Loader replaces a targeted row's
`config` instead of deep-merging it. When DeepSeek Harness updates the Chat preset, run
`pnpm sync:preset` to regenerate it from the installed Harness.

`pnpm check:preset` compares this file with the running installation and fails on drift;
`pnpm sync:preset --check` fails when the file is stale. Both skip when `DSH_INSTALL_DIR` is
unset (for example in CI).

The plugin supports Harness `0.3.0-rc.1` and newer, with no upper bound: the Host shapes it
uses are mirrored in [`src/dsh/contracts.ts`](../src/dsh/contracts.ts) and
[`src/dsh/paths.ts`](../src/dsh/paths.ts), and `tests/compat` verifies them against the real
packages. See [COMPATIBILITY.md](COMPATIBILITY.md) for the policy, the compatibility table and
the adaptation steps for a new Harness release.

If the Chat preset was edited from the Web UI, that profile-level edit wins over this bundle
and the tool disappears from Chat; merge the interpreter row into the profile patch or
remove the override.

`@pydantic/monty` is pinned exactly, because the editor exposes its resource limits and
error classes. Re-run `pnpm check` when bumping it.

## Development

```sh
pnpm install
pnpm check          # build, typecheck, lint, format, tests, package + preset checks
pnpm test:unit      # pure logic
pnpm test:integration   # real Monty worker pool
pnpm sync:preset    # regenerate cordis.patch.yml from the installed Harness
```

While the bundle is installed from this directory, rebuild (`pnpm build`) and ask the agent
to run `dsh_reload` (or toggle the bundle in **Plugins**) to pick up host changes; a new Chat
session applies preset changes.

Source layout:

- `src/index.ts` — bundle entry: plugin metadata and `apply`.
- `src/plugin.ts` — composition root: build the runtime, register the tool, tear down.
- `src/dsh/` — local mirror of the Host contracts and `$DSH_HOME` paths the plugin uses.
- `src/core/` — shared contracts, limits, text helpers, abort handling.
- `src/tool/` — `run_python` definition, argument validation, description, rendering.
- `src/runtime/` — one call: fold drafts, stage them, feed, assemble; staging cleanup.
- `src/drafts/` — session-log draft fold and per-session cursor.
- `src/sandbox/` — Monty pool, hibernation snapshots, loader, error classification.
- `scripts/check-*.mjs` — static package and preset checks.

Imports only point downward: `core` is the shared kernel; `drafts` and `sandbox` may import
`core`; `runtime` may import `core` and `drafts`; `tool` may import `core` and `runtime`;
`plugin.ts` wires everything and `index.ts` imports only `plugin.ts`. ESLint enforces the
matrix.

The compiled output imports only `@pydantic/monty`: the plugin mirrors every Host shape it
uses, so a published install resolves no DeepSeek Harness package and its `.d.ts` files stay
self-contained. `pnpm check:package` enforces both rules.

## Releasing

`.github/workflows/publish.yml` publishes on every push to `main` and can be dispatched from
`main`; its first step refuses any other ref, because the job holds the token that writes the
release. The run installs, then `pnpm check:publish` builds, typechecks, lints, runs the unit and
integration tests, checks the package shape, and asserts the file list `npm pack` would ship.

npm publishing goes through a trusted publisher bound to this repository and that workflow
filename, so there is no token in the repository. The job publishes when the version in
`package.json` is not on the registry yet, and refuses the `0.0.0-*` range the placeholder
releases use. A version that is already there is skipped, so re-running a run is harmless.

The same job then tags that version and publishes the GitHub release for it: tag and title
`v<version>`, notes generated from the pull requests merged since the previous release, and a
prerelease marker for a version with a suffix such as `0.2.0-rc.1`. The tag goes on the commit
the run is on — the default branch tip — because the Releases API asks for the `workflows` scope
when the target commit's `.github/workflows/` tree differs from the tip, and a `GITHUB_TOKEN`
never has it. That step is idempotent and also runs when npm already had the version, so
re-running repairs a missed tag or release.

A release is therefore: bump `package.json`, merge to `main`, watch the workflow. Run
`pnpm check:publish` locally first to see the tarball assertion before CI does.

## Uninstall

Remove the bundle from **Plugins**. The Chat preset falls back to the shipped definition, no
session events were added, and the only residual files are staging directories and expired
hibernation snapshots under the Harness cache (removed on the next activation or deletable at
any time).
