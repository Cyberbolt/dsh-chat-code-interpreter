/**
 * Shared access to the running DeepSeek Harness installation for the preset
 * checks.
 *
 * Desktop keeps the Harness inside an ASAR archive, which only Electron's
 * patched filesystem can read. A plain Node process therefore re-runs the same
 * script through `DSH_NODE_EXECUTABLE` with `ELECTRON_RUN_AS_NODE=1`; the child
 * sets a marker so it does not re-exec again.
 * @module dsh-chat-code-interpreter/scripts/dsh-install
 */

import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

/** The Harness installation directory, or undefined outside a Harness shell. */
export function installDir() {
  return process.env.DSH_INSTALL_DIR;
}

/**
 * Re-run the calling script under the Harness runtime when the installation
 * lives inside an ASAR archive.
 * @param metaUrl - the caller's `import.meta.url`.
 * @param marker - environment variable that marks the child run.
 * @returns never; exits the parent process after the child was started.
 */
export function reexecForAsar(metaUrl, marker) {
  const dir = installDir();
  const runtime = process.env.DSH_NODE_EXECUTABLE;
  if (
    dir === undefined ||
    dir.length === 0 ||
    !dir.includes('.asar') ||
    runtime === undefined ||
    process.env[marker] === '1'
  ) {
    return;
  }
  const result = spawnSync(runtime, [fileURLToPath(metaUrl)], {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', [marker]: '1' },
  });
  if (result.error !== undefined) {
    console.error(`could not re-run under the Harness runtime: ${result.error.message}`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

/**
 * Resolve one package from the installed Harness tree.
 * @param dir - installation directory.
 * @param specifier - package name or subpath.
 * @returns the resolved file path.
 */
export function resolveFromInstall(dir, specifier) {
  const require = createRequire(join(dir, 'package.json'));
  return require.resolve(specifier);
}

/**
 * Path of the Chat preset shipped by the installed Web bundle.
 * @param dir - installation directory.
 * @returns absolute path to `presets/chat.patch.yml`.
 */
export function shippedChatPresetPath(dir) {
  const packagePath = resolveFromInstall(dir, '@deepseek-ai/dsh-web-app/package.json');
  return join(dirname(packagePath), 'presets', 'chat.patch.yml');
}

/**
 * Read one patch file and return the declared `preset-chat` config.
 * @param patchPath - a shipped `chat.patch.yml` file.
 * @returns the declaration's `config` object.
 */
export async function chatPresetConfig(patchPath) {
  const patch = parseYaml(await readFile(patchPath, 'utf8'));
  const inserted = Array.isArray(patch)
    ? (patch.find((entry) => Array.isArray(entry?.insert))?.insert ?? [])
    : [];
  const row = inserted.find((entry) => entry?.id === 'preset-chat');
  if (row === undefined) {
    throw new Error(`${patchPath} no longer declares preset-chat`);
  }
  return row.config;
}
