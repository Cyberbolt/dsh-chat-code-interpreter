#!/usr/bin/env node
/**
 * Report whether a newer DeepSeek Harness release than the pinned floor exists
 * on npm.
 *
 * The plugin's `devDependencies` pin the supported floor; `engines.dsh` admits
 * every newer release. This script answers "is there a release the maintainers
 * have not looked at yet?", which the weekly canary workflow turns into a
 * compatibility check (and, on drift, a pull request or an issue).
 *
 * The npm `latest` tag of the `@deepseek-ai/*` packages is a placeholder
 * (`0.0.1-rc.x`), so the newest version is the highest published semver, never
 * a tag.
 *
 * Usage:
 *   node scripts/check-dsh-release.mjs          # human-readable result
 *   node scripts/check-dsh-release.mjs --json   # { pinned, latest, behind, tags }
 */

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageName = '@deepseek-ai/dsh-tools';
const registry = (process.env.DSH_REGISTRY ?? 'https://registry.npmjs.org').replace(/\/+$/u, '');
const asJson = process.argv.includes('--json');

/**
 * Print a failure and exit non-zero.
 * @param {string} message - what went wrong.
 */
function fail(message) {
  console.error(`check-dsh-release: ${message}`);
  process.exit(1);
}

let manifest;
try {
  manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
} catch (error) {
  fail(`could not read package.json: ${error.message}`);
}

const pinned = manifest.devDependencies?.[packageName];
if (typeof pinned !== 'string' || semver.valid(pinned) === null) {
  fail(`devDependencies["${packageName}"] must pin an exact version`);
}

let metadata;
try {
  const url = `${registry}/${packageName.replace('/', '%2F')}`;
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (!response.ok) fail(`${url} answered ${response.status}`);
  metadata = await response.json();
} catch (error) {
  fail(`could not query the npm registry: ${error.message}`);
}

const versions = Object.keys(metadata.versions ?? {}).filter((version) => semver.valid(version));
const latest = versions.sort(semver.rcompare)[0];
if (latest === undefined) fail(`the registry lists no published version of ${packageName}`);
const tags = metadata['dist-tags'] ?? {};
const behind = semver.gt(latest, pinned);

if (asJson) {
  console.log(JSON.stringify({ pinned, latest, behind, tags }));
} else if (behind) {
  const tag = Object.entries(tags).find(([, version]) => version === latest)?.[0] ?? 'untagged';
  console.log(
    `check-dsh-release: the pinned floor is ${pinned}; ${latest} (${tag}) is published — adapt and release`,
  );
} else {
  console.log(`check-dsh-release: up to date (pinned ${pinned}, newest ${latest})`);
}
