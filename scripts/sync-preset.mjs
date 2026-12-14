#!/usr/bin/env node
/**
 * Regenerate the restated Chat preset in `cordis.patch.yml`.
 *
 * The Loader replaces a targeted row's whole `config`, so a bundle that adds a
 * row to `preset-chat` has to restate the shipped declaration. This script
 * takes the shipped `chat.patch.yml` (from the installed Harness or an
 * explicit `--from` file) and inserts this bundle's interpreter row, which is
 * what keeps the override in sync across Harness releases.
 *
 * Usage:
 *   node scripts/sync-preset.mjs                 # rewrite from the installed DSH
 *   node scripts/sync-preset.mjs --check         # fail when the file is stale
 *   node scripts/sync-preset.mjs --from <file>   # use a shipped chat.patch.yml
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import { stringify as stringifyYaml } from 'yaml';
import {
  chatPresetConfig,
  installDir,
  reexecForAsar,
  shippedChatPresetPath,
} from './lib/dsh-install.mjs';

// Desktop keeps the Harness inside an ASAR archive; re-run under its runtime.
reexecForAsar(import.meta.url, 'DSH_SYNC_PRESET_CHILD');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'cordis.patch.yml');
const INTERPRETER_ID = 'chat-code-interpreter';
const PACKAGE_NAME = 'dsh-chat-code-interpreter';

const args = process.argv.slice(2);
const check = args.includes('--check');
const fromIndex = args.indexOf('--from');
const from = fromIndex >= 0 ? args[fromIndex + 1] : undefined;
if (fromIndex >= 0 && from === undefined) {
  console.error('sync-preset: --from requires a chat.patch.yml path');
  process.exit(1);
}

const HEADER = `# The Chat agent preset, restated: the Loader replaces a targeted row's whole
# \`config\`, never deep-merging it, so this file mirrors
# @deepseek-ai/dsh-web-app/presets/chat.patch.yml and adds one row.
#
# The second row mounts the same package once at profile level with the host
# half switched off. The Web client discovers a package's \`dsh.client\` browser
# half from package-level Loader entries only, and the preset's rows live in a
# detached preset tree, so this inert row is what makes \`client/client.js\`
# reach the page. \`installTool: false\` keeps \`run_python\` out of every other
# preset: the tool is registered by the Chat preset row above.
#
# Regenerate with \`pnpm sync:preset\` after a Harness update; \`pnpm check:preset\`
# fails when this file drifts from the installed Harness. The DSH-version policy
# is documented in docs/COMPATIBILITY.md.`;

function sourcePath() {
  if (from !== undefined) return resolve(from);
  const dir = installDir();
  if (dir === undefined || dir.length === 0) {
    throw new Error('set DSH_INSTALL_DIR or pass --from <chat.patch.yml>');
  }
  return shippedChatPresetPath(dir);
}

/** This bundle's plugin row, mounted inside the Chat preset. */
function interpreterRow() {
  return { id: INTERPRETER_ID, name: PACKAGE_NAME };
}

/**
 * The profile-level row that publishes this package's browser half.
 * The Web client loads `dsh.client` from package-level Loader entries only, and
 * the Chat preset's rows live in a detached preset tree, so this row exists for
 * discovery; `installTool: false` leaves tool registration to the preset row.
 * @returns the insert patch holding the browser-half row.
 */
function browserHalfPatch() {
  return {
    insert: [
      { id: 'chat-code-interpreter-ui', name: PACKAGE_NAME, config: { installTool: false } },
    ],
  };
}

/**
 * Insert or replace the interpreter row without touching the shipped rows.
 * @param {unknown} config - shipped Chat preset config.
 * @returns the config with this bundle's row added.
 */
function withInterpreter(config) {
  if (config === null || typeof config !== 'object' || !Array.isArray(config.plugins)) {
    throw new Error('the shipped Chat preset no longer has a plugins list');
  }
  if (config.id !== 'chat') {
    throw new Error(`the shipped Chat preset declares id "${String(config.id)}"`);
  }
  const plugins = config.plugins.map((row) =>
    row !== null && typeof row === 'object' ? { ...row } : row,
  );
  const existing = plugins.findIndex((row) => row?.id === INTERPRETER_ID);
  if (existing >= 0) {
    plugins[existing] = interpreterRow();
  } else {
    const anchor = plugins.findIndex((row) => row?.id === 'tool-web');
    const compaction = plugins.findIndex((row) => row?.id === 'compaction');
    const at = anchor >= 0 ? anchor + 1 : compaction >= 0 ? compaction : plugins.length;
    plugins.splice(at, 0, interpreterRow());
  }
  return { ...config, plugins };
}

/**
 * Build the exact file content: fixed header plus the restated declaration.
 * @returns the formatted YAML text.
 */
async function render() {
  const patchPath = sourcePath();
  const config = await chatPresetConfig(patchPath);
  const row = {
    id: 'preset-chat',
    name: '@deepseek-ai/dsh-agent-preset',
    config: withInterpreter(config),
  };
  const raw = `${HEADER}\n${stringifyYaml([row, browserHalfPatch()], { lineWidth: 0 })}`;
  const options = { ...((await prettier.resolveConfig(target)) ?? {}), parser: 'yaml' };
  return prettier.format(raw, options);
}

let generated;
try {
  generated = await render();
} catch (error) {
  console.error(`sync-preset: ${error.message}`);
  process.exit(1);
}

const current = await readFile(target, 'utf8').catch(() => '');
if (check) {
  if (current === generated) {
    console.log('sync-preset: ok (cordis.patch.yml is current)');
    process.exit(0);
  }
  console.error('sync-preset: cordis.patch.yml is stale; run `pnpm sync:preset`');
  process.exit(1);
}
if (current === generated) {
  console.log('sync-preset: cordis.patch.yml is already current');
  process.exit(0);
}
await writeFile(target, generated, 'utf8');
console.log('sync-preset: wrote cordis.patch.yml');
