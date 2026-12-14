#!/usr/bin/env node
/**
 * Static checks for the published bundle: manifest fields, required files,
 * the Chat preset row, locale metadata, the icon, and the compiled import
 * surface.
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const notes = [];

function check(condition, message) {
  if (!condition) failures.push(message);
}

function readJson(path) {
  return readFile(path, 'utf8').then((text) => JSON.parse(text));
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function walk(dir, extension, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path, extension, out);
    else if (extname(entry.name) === extension) out.push(path);
  }
  return out;
}

const pkg = await readJson(join(root, 'package.json'));
check(pkg.name === 'dsh-chat-code-interpreter', 'package name must be dsh-chat-code-interpreter');
check(pkg.type === 'module', 'package must be an ES module');
check(/^\d+\.\d+\.\d+(?:-|$)/u.test(pkg.version ?? ''), 'package version must be valid semver');
check(
  pkg.dsh?.bundle?.patch === './cordis.patch.yml',
  'dsh.bundle.patch must name ./cordis.patch.yml',
);
check(typeof pkg.engines?.dsh === 'string', 'engines.dsh must declare the supported Harness range');
check(typeof pkg.engines?.node === 'string', 'engines.node must be declared');
check(
  pkg.exports?.['.']?.default === './dist/index.js',
  'exports["."].default must be dist/index.js',
);
check(
  pkg.exports?.['.']?.types === './dist/index.d.ts',
  'exports["."].types must be dist/index.d.ts',
);
check(pkg.exports?.['./icon'] === './icon.svg', 'exports["./icon"] must be icon.svg');
check(Array.isArray(pkg.files) && pkg.files.includes('dist'), 'files must include dist');

const required = [
  'dist/index.js',
  'dist/index.d.ts',
  'cordis.patch.yml',
  'locale/en.json',
  'locale/zh.json',
  'icon.svg',
  'README.md',
  'README.zh.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'THIRD_PARTY_NOTICES.zh.md',
];
for (const file of required) {
  check(await exists(join(root, file)), `missing required file: ${file}`);
}

const patch = parseYaml(await readFile(join(root, 'cordis.patch.yml'), 'utf8'));
const override = Array.isArray(patch) ? patch.find((row) => row?.id === 'preset-chat') : undefined;
check(override !== undefined, 'cordis.patch.yml must override the preset-chat row');
const plugins = override?.config?.plugins;
check(Array.isArray(plugins), 'preset-chat must declare a plugins list');
if (Array.isArray(plugins)) {
  const ours = plugins.filter((row) => row?.id === 'chat-code-interpreter');
  check(ours.length === 1, 'preset-chat must mount chat-code-interpreter exactly once');
  check(ours[0]?.name === 'dsh-chat-code-interpreter', 'the interpreter row must name the package');
}

for (const language of ['en', 'zh']) {
  const path = join(root, 'locale', `${language}.json`);
  if (!(await exists(path))) continue;
  const locale = await readJson(path);
  check(
    typeof locale.meta?.title === 'string' && locale.meta.title.length > 0,
    `locale/${language}.json meta.title must be set`,
  );
  check(
    typeof locale.meta?.description === 'string' && locale.meta.description.length > 0,
    `locale/${language}.json meta.description must be set`,
  );
  check(
    locale.meta?.detail === undefined,
    `locale/${language}.json must not declare a detail document (README is the fallback)`,
  );
}

const iconPath = join(root, 'icon.svg');
if (await exists(iconPath)) {
  const icon = await readFile(iconPath, 'utf8');
  check(icon.trimStart().startsWith('<svg'), 'icon.svg must be an SVG document');
  check(icon.includes('viewBox="0 0 36 36"'), 'icon.svg must use the 36x36 plugin icon viewBox');
  check(
    !/<text|<style|<script|<image|foreignObject/u.test(icon),
    'icon.svg must contain only self-contained vector geometry',
  );
  const info = await stat(iconPath);
  check(info.size <= 256 * 1024, 'icon.svg must stay under 256 KiB');
}

const distDir = join(root, 'dist');
if (await exists(distDir)) {
  const allowed = new Set([
    '@pydantic/monty',
    '@pydantic/monty/node',
    '@deepseek-ai/dsh-home-paths',
  ]);
  const specifierPattern =
    /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s+['"]([^'"]+)['"]/gu;
  for (const file of await walk(distDir, '.js')) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(specifierPattern)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      if (specifier === undefined) continue;
      if (specifier.startsWith('.') || specifier.startsWith('node:')) continue;
      if (!allowed.has(specifier)) {
        failures.push(
          `${relative(root, file)} imports "${specifier}"; compiled output may import only ` +
            `${[...allowed].join(', ')}`,
        );
      }
    }
  }
  notes.push(`dist imports are limited to ${[...allowed].join(', ')}`);
}

if (failures.length > 0) {
  console.error('check-package: FAILED');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(
  `check-package: ok (${required.length} files, ${notes.length === 0 ? 'no dist' : notes[0]})`,
);
