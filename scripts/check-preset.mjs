#!/usr/bin/env node
/**
 * Compare the restated Chat preset in this bundle with the shipped preset of
 * the running DeepSeek Harness installation.
 *
 * The Loader replaces a targeted row's whole `config`, so an upstream Chat
 * preset change must be mirrored here. Without `DSH_INSTALL_DIR` (for example
 * in CI) the check is skipped; locally it runs as part of `pnpm check`.
 */

import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const installDir = process.env.DSH_INSTALL_DIR;

// The Desktop installation lives inside an ASAR archive, which only Electron's
// patched filesystem can read. Re-run this check under the application's Node
// runtime when the caller is a plain Node.js process.
const electronNode = process.env.DSH_NODE_EXECUTABLE;
if (
  installDir !== undefined &&
  installDir.includes('.asar') &&
  electronNode !== undefined &&
  process.env.DSH_CHECK_PRESET_CHILD !== '1'
) {
  const result = spawnSync(electronNode, [fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_CHECK_PRESET_CHILD: '1' },
  });
  if (result.error !== undefined) {
    console.error(
      `check-preset: could not re-run under the Harness runtime: ${result.error.message}`,
    );
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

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

if (installDir === undefined || installDir.length === 0) {
  console.log('check-preset: skipped (DSH_INSTALL_DIR is not set)');
  process.exit(0);
}

const require = createRequire(join(installDir, 'package.json'));
let shippedPath;
try {
  const packagePath = require.resolve('@deepseek-ai/dsh-web-app/package.json');
  shippedPath = join(dirname(packagePath), 'presets', 'chat.patch.yml');
} catch (error) {
  console.error(`check-preset: could not locate the shipped Chat preset: ${error.message}`);
  process.exit(1);
}

const shippedPatch = parseYaml(await readFile(shippedPath, 'utf8'));
const inserted = Array.isArray(shippedPatch)
  ? (shippedPatch.find((row) => Array.isArray(row?.insert))?.insert ?? [])
  : [];
const shippedRow = inserted.find((row) => row?.id === 'preset-chat');
if (shippedRow === undefined) {
  console.error(`check-preset: ${shippedPath} no longer declares preset-chat`);
  process.exit(1);
}

const local = stable(stripInterpreter(localRow.config));
const shipped = stable(shippedRow.config);
if (JSON.stringify(local) !== JSON.stringify(shipped)) {
  console.error(
    'check-preset: FAILED — the restated Chat preset drifted from the installed Harness',
  );
  console.error(`shipped: ${shippedPath}`);
  console.error('\nExpected (shipped, without the interpreter row):');
  console.error(JSON.stringify(shipped, null, 2));
  console.error('\nFound (cordis.patch.yml, without the interpreter row):');
  console.error(JSON.stringify(local, null, 2));
  process.exit(1);
}

console.log(
  'check-preset: ok (Chat preset matches the installed Harness plus the interpreter row)',
);
