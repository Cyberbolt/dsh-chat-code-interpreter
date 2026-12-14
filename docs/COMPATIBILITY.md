# DeepSeek Harness compatibility

This plugin supports **DeepSeek Harness `0.3.0-rc.1` and newer**, including versions released
after this plugin build. The policy is the same one `dsh-iphone-mirroring` uses: a required
floor, no upper bound, Host shapes mirrored locally, and a drift check that turns a breaking
Harness change into a reviewed adaptation instead of a silent failure.

## Supported versions

- `engines.dsh` is `>=0.3.0-rc.1`. DSH checks it at install and activation, so the floor is
  enforced and every newer release is admitted. There is deliberately no upper bound: a range
  written today cannot know which future releases will work.
- `devDependencies` pin the four `@deepseek-ai/*` packages to the floor. They are used only to
  verify the mirrored contracts; the published package has no DSH dependency.
- `0.3.0-rc.1` is the oldest supported release. Older Harness versions are not supported.
- `0.3.0-rc.2` (the current npm `next` tag) was verified against this build: the upgrade
  guides for `0.3.0-rc.1` and `0.3.0-rc.2` do not change any surface listed below, and the
  Chat preset is unchanged.

## What the plugin uses from the Harness

| Harness surface                                                            | Used by                                              | Mirrored in                     | Verified by                                                                         |
| -------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------- |
| `ctx.tools.register(tool)` and the `ToolDefinition` shape                  | `src/plugin.ts`, `src/tool/tool.ts`                  | `src/dsh/contracts.ts`          | `tests/compat/contracts.test-d.ts`, `tests/compat/host.test.ts`                     |
| Tool parameter/output JSON Schema                                          | `src/tool/schema.ts`                                 | `src/dsh/contracts.ts`          | `tests/compat/host.test.ts` (the Host validator must accept it)                     |
| `ToolRunContext` (`signal`, `callId`, `agent`)                             | `src/tool/tool.ts`                                   | `src/dsh/contracts.ts`          | type assertions                                                                     |
| `Agent.session`, `Agent.ctx.effect`                                        | `src/tool/tool.ts`                                   | `src/dsh/contracts.ts`          | type assertions                                                                     |
| Session log (`seq`, `readEvents`) and the `tool/call` payload              | `src/drafts/`                                        | `src/dsh/contracts.ts`          | type assertions, malformed-event tests                                              |
| The shipped Chat preset (`preset-chat`)                                    | `cordis.patch.yml`                                   | restated file                   | `pnpm check:preset`, `pnpm sync:preset --check`, the weekly canary                  |
| `$DSH_HOME/cache` path resolution                                          | `src/runtime/staging.ts`, `src/sandbox/snapshots.ts` | `src/dsh/paths.ts`              | `tests/compat/host.test.ts` compares it with the Host helper                        |
| The keyed `tool.call.toolview` slot and the `dsh.client` manifest          | `client/client.js`, `package.json`                   | not mirrored (browser artifact) | `tests/unit/client/card.test.ts`, `scripts/check-package.mjs`, live slot inspection |
| Client locale service and the theme's `--shiki-*` / `--dsw-alias-*` tokens | `client/client.js`                                   | not mirrored (browser artifact) | card tests, and every rule falls back to a token so a rename only changes looks     |

Keeping these mirrors local also makes the published `.d.ts` files self-contained: they no
longer import packages that only exist inside a Harness installation.

## Behavior on a newer Harness

The plugin never hard-fails Chat mode because of a Host change:

- **Activation**: if `ctx.tools.register` is missing or registration throws, the plugin logs an
  error and leaves the Chat preset composable without `run_python`. A preset child that throws
  can make the whole preset fail to compose, so degrading is safer than crashing.
- **Execution**: if the Agent no longer exposes a session log, a call returns a tool error that
  names the plugin, and the conversation continues.
- **Draft persistence**: `save_as` depends on the committed `tool/call` payload. If a future
  Harness changes that payload, drafts stop persisting, a warning is logged once per session,
  and ordinary calls still work. The type assertions catch the change before release.
- **Cache paths**: the cache is derived data, so a changed `$DSH_HOME` rule at worst strands a
  stale staging directory or hibernation snapshot under the old location.
- **Conversation card**: the card is a client plugin registered in the keyed
  `tool.call.toolview` slot. If a future Harness stops dispatching `run_python` there or
  changes the owner props, the registration simply goes unused and the generic row renders;
  the tool keeps working. Renamed theme tokens degrade the appearance (every rule carries a
  fallback), never the rendering.

## Verification

- `pnpm check` builds, type-checks, lints, formats, tests, and runs the package and preset
  checks.
- `tests/compat/contracts.test-d.ts` fails `pnpm typecheck` when a mirrored Host shape no
  longer matches the pinned floor.
- `tests/compat/host.test.ts` runs the real Host validator and path helper from
  `devDependencies`, so the same checks can be pointed at another version by installing it.
- `pnpm check:preset` compares `cordis.patch.yml` with the installed Harness; it skips when
  `DSH_INSTALL_DIR` is unset.
- `pnpm sync:preset --check` fails when the restated Chat preset is stale.
- `.github/workflows/dsh-upstream.yml` runs weekly: it checks the newest published DSH,
  runs type checking and unit tests against it, regenerates the preset, and opens a pull
  request when the preset changed or an issue when the mirror no longer matches.

## Adapting to a new Harness release

1. Read the upgrade guides for the surfaces above: `docs/upgrade-guide/v<old-version>/README.md`
   in the installed Harness (or the `deepseek-ai/deepseek-harness` repository). Walk the
   directories from the current floor up to the target, one step at a time.
2. Verify against the new version without committing the bump:
   `pnpm add -D --save-exact @deepseek-ai/dsh-tools@<v> @deepseek-ai/dsh-session@<v> @deepseek-ai/dsh-agent@<v> @deepseek-ai/dsh-home-paths@<v>`,
   then `pnpm install && pnpm typecheck && pnpm test`. Restore the floor pins afterwards, or
   let the canary workflow run the same check. The npm `latest` tag is a placeholder; compare
   actual published versions instead.
3. Fix `src/dsh/contracts.ts` (and `src/dsh/paths.ts`) plus the call sites the compiler points
   at. Keep the mirror as narrow as the plugin's usage; extra Host fields do not need mirroring.
4. Run `pnpm sync:preset` when the Chat preset changed, then `pnpm check:preset`.
5. Re-check the browser half's contracts: the slot catalog (`cordis_inspect` client `Slots`),
   the `dsh.client` manifest fields, and the `--shiki-*` palette. Update `client/client.js`
   and its offline test when they move.
6. Update this document, the README version line, and release the plugin. Raise
   `engines.dsh`'s floor only when a newer release becomes a deliberate new minimum; otherwise
   keep the floor and stay compatible with older Harnesses.

## Adding a new Host surface

Mirror only the members the plugin reads or writes, add the matching type/runtime assertion in
`tests/compat`, and document the surface in the table above. Do not import the Host package in
`src/`; the ESLint layer rules reject `@deepseek-ai/*` imports so the shipped bundle stays
dependency-free.
