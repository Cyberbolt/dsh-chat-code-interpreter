#!/usr/bin/env node
/**
 * Compare the restated Chat preset in this bundle with the shipped preset of
 * the running DeepSeek Harness installation.
 *
 * The Loader replaces a targeted row's whole `config`, so an upstream Chat
 * preset change must be mirrored here. Without `DSH_INSTALL_DIR` (for example
 * in CI) the check is skipped; locally it runs as part of `pnpm check`.
 * `pnpm sync:preset` regenerates the restated row from the installed Harness.
 */

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import {
  chatPresetConfig,
  installDir,
  reexecForAsar,
  shippedChatPresetPath,
} from './lib/dsh-install.mjs';

// Desktop keeps the Harness inside an ASAR archive; re-run under its runtime.
reexecForAsar(import.meta.url, 'DSH_CHECK_PRESET_CHILD');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) sorted[key] = stable(value[key]);
    return sorted;
  }
  return value;
}

function stripInterpreter(config) {
  if (config === null || typeof config !== 'object' || !Array.isArray(config.plugins))
    return config;
  return {
    ...config,
    plugins: config.plugins.filter((row) => row?.id !== 'chat-code-interpreter'),
  };
}

const localPatch = parseYaml(await readFile(join(root, 'cordis.patch.yml'), 'utf8'));
const localRow = Array.isArray(localPatch)
  ? localPatch.find((row) => row?.id === 'preset-chat')
  : undefined;
if (localRow === undefined) {
  console.error('check-preset: cordis.patch.yml does not override preset-chat');
  process.exit(1);
}

const dir = installDir();
if (dir === undefined || dir.length === 0) {
  console.log('check-preset: skipped (DSH_INSTALL_DIR is not set)');
  process.exit(0);
}

let shippedPath;
let shipped;
try {
  shippedPath = shippedChatPresetPath(dir);
  shipped = await chatPresetConfig(shippedPath);
} catch (error) {
  console.error(`check-preset: could not read the shipped Chat preset: ${error.message}`);
  process.exit(1);
}

const local = stable(stripInterpreter(localRow.config));
const expected = stable(shipped);
if (JSON.stringify(local) !== JSON.stringify(expected)) {
  console.error(
    'check-preset: FAILED — the restated Chat preset drifted from the installed Harness',
  );
  console.error(`shipped: ${shippedPath}`);
  console.error('\nExpected (shipped, without the interpreter row):');
  console.error(JSON.stringify(expected, null, 2));
  console.error('\nFound (cordis.patch.yml, without the interpreter row):');
  console.error(JSON.stringify(local, null, 2));
  console.error('\nRun `pnpm sync:preset` to regenerate cordis.patch.yml.');
  process.exit(1);
}

console.log(
  'check-preset: ok (Chat preset matches the installed Harness plus the interpreter row)',
);
