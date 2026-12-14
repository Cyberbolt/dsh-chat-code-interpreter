#!/usr/bin/env node
/**
 * Static checks for the published bundle: manifest fields, required files,
 * the Chat preset row, locale metadata, the DSH icon, the repository-level
 * storefront tile, and the compiled import surface. With `--tarball`, also
 * checks the file list `npm pack` would ship.
 */

import { execFileSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const notes = [];
const checkTarball = process.argv.includes('--tarball');
let tarballSummary = null;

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

/** Collect files whose name ends with a suffix, such as `.d.ts`. */
async function walkSuffix(dir, suffix, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walkSuffix(path, suffix, out);
    else if (entry.name.endsWith(suffix)) out.push(path);
  }
  return out;
}

const imageExtensions = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp']);
const maxDetailBytes = 1024 * 1024;
const maxDetailImageBytes = 5 * 1024 * 1024;

/** True when the manifest's `files` array would ship the given package-relative path. */
function packaged(target) {
  const topLevel = target.split('/')[0];
  return (pkg.files ?? []).some((entry) => {
    if (typeof entry !== 'string') return false;
    const normalized = entry.replace(/^\.\//u, '');
    return normalized === target || normalized === topLevel || target.startsWith(`${normalized}/`);
  });
}

/** The localized README that a locale's `meta.detail` must show on the bundle's page. */
function localizedReadme(language) {
  return language === 'en' ? 'README.md' : `README.${language}.md`;
}

/** True for a `/`-separated package-relative path without empty, `.`, `..`, or backslash segments. */
function isPackageRelative(target) {
  return (
    !target.startsWith('/') &&
    !target.includes('\\') &&
    !/^[a-z][a-z0-9+.-]*:/iu.test(target) &&
    !target.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  );
}

/**
 * Validate a locale's `meta.detail` README: the path, the packaged document, and its local images.
 * DSH renders the document on the plugin page, so a missing or oversized file is a page failure.
 */
async function checkDetail(language, detail) {
  const label = `locale/${language}.json meta.detail`;
  const expected = localizedReadme(language);
  if (typeof detail !== 'string' || detail.length === 0) {
    check(false, `${label} must be a non-empty string naming ${expected}`);
    return;
  }
  if (!isPackageRelative(detail)) {
    check(false, `${label} must be a package-relative path written with "/"`);
    return;
  }
  if (!/\.(?:md|markdown)$/iu.test(detail)) {
    check(false, `${label} must name a Markdown document`);
    return;
  }
  check(detail === expected, `${label} must name ${expected}`);

  const documentPath = join(root, detail);
  if (!(await exists(documentPath))) {
    check(false, `${label} names a missing document: ${detail}`);
    return;
  }
  check((await stat(documentPath)).size <= maxDetailBytes, `${detail} must stay under 1 MiB`);
  check(packaged(detail), `files must include ${detail}`);

  const markdown = await readFile(documentPath, 'utf8');
  for (const match of markdown.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu)) {
    const source = match[1];
    // Absolute URLs, data URLs, and fragment-only destinations are not package files.
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(source)) continue;
    // A leading "/" is package-root relative, as DSH resolves it; other destinations are document relative.
    const baseDir = source.startsWith('/') ? root : dirname(documentPath);
    const imagePath = resolve(baseDir, source.startsWith('/') ? source.slice(1) : source);
    const imageRelative = relative(root, imagePath);
    if (imageRelative === '' || imageRelative.startsWith('..') || imageRelative.startsWith('/')) {
      check(false, `${detail} must reference the image by a path inside the package: ${source}`);
      continue;
    }
    check(
      imageExtensions.has(extname(imagePath).toLowerCase()),
      `${detail} must reference an SVG or raster image: ${source}`,
    );
    if (!(await exists(imagePath))) {
      check(false, `${detail} references a missing image: ${source}`);
      continue;
    }
    check(
      (await stat(imagePath)).size <= maxDetailImageBytes,
      `${imageRelative} must stay under 5 MiB`,
    );
    check(packaged(imageRelative), `files must include ${imageRelative}`);
  }
}

const pkg = await readJson(join(root, 'package.json'));
/** Oldest Harness release this plugin supports; `engines.dsh` has no upper bound. */
const DSH_FLOOR = '0.3.0-rc.1';
check(pkg.name === 'dsh-chat-code-interpreter', 'package name must be dsh-chat-code-interpreter');
check(pkg.type === 'module', 'package must be an ES module');
check(/^\d+\.\d+\.\d+(?:-|$)/u.test(pkg.version ?? ''), 'package version must be valid semver');
check(
  pkg.dsh?.bundle?.patch === './cordis.patch.yml',
  'dsh.bundle.patch must name ./cordis.patch.yml',
);
check(
  pkg.engines?.dsh === `>=${DSH_FLOOR}`,
  `engines.dsh must be ">=${DSH_FLOOR}": the supported floor with no upper bound`,
);
check(typeof pkg.engines?.node === 'string', 'engines.node must be declared');
for (const name of Object.keys(pkg.dependencies ?? {})) {
  if (name.startsWith('@deepseek-ai/')) {
    failures.push(
      `dependencies must not contain "${name}"; the shipped plugin mirrors Host shapes instead of importing them`,
    );
  }
}
for (const name of [
  '@deepseek-ai/dsh-agent',
  '@deepseek-ai/dsh-home-paths',
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-tools',
]) {
  check(
    pkg.devDependencies?.[name] === DSH_FLOOR,
    `${name} must pin the supported floor ${DSH_FLOOR} in devDependencies`,
  );
}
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
check(
  pkg.exports?.['./client'] === './client/client.js',
  'exports["./client"] must be ./client/client.js',
);
check(
  pkg.dsh?.client?.platform === 'web',
  'dsh.client.platform must be "web": the card loads in the Web/Desktop page',
);
check(
  Array.isArray(pkg.dsh?.client?.inject) &&
    pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-tool'),
  'dsh.client.inject must order the Tool UI package before the card',
);
check(Array.isArray(pkg.files) && pkg.files.includes('client'), 'files must include client');

const required = [
  'dist/index.js',
  'dist/index.d.ts',
  'client/client.js',
  'cordis.patch.yml',
  'locale/en.json',
  'locale/zh.json',
  'icon.svg',
  'README.md',
  'README.zh.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'THIRD_PARTY_NOTICES.zh.md',
  'docs/TECHNICAL.md',
  'docs/TECHNICAL.zh.md',
  'docs/COMPATIBILITY.md',
  'docs/COMPATIBILITY.zh.md',
  'docs/preview.svg',
];
for (const file of required) {
  check(await exists(join(root, file)), `missing required file: ${file}`);
}

/**
 * The tarball npm would publish: its file list and unpacked size.
 * `prepack` builds the package, so this compares the packed tree, not the
 * working directory.
 */
function npmPack() {
  const windows = process.platform === 'win32';
  const [pack] = JSON.parse(
    execFileSync(windows ? 'npm.cmd' : 'npm', ['pack', '--dry-run', '--json'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      // A dry run downloads nothing, and a stale user cache (for example
      // root-owned files left by an old npm) must not fail a packaging check.
      env: { ...process.env, npm_config_cache: join(tmpdir(), 'dsh-check-package-cache') },
      // Node cannot launch a `.cmd` shim without a shell on Windows.
      shell: windows,
    }),
  );
  return pack;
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

// The browser half is discovered from package-level Loader entries only, so the
// patch must also mount the package once outside the preset with the Host half
// switched off; without it the card never reaches the page.
const browserHalfRows = (Array.isArray(patch) ? patch : []).flatMap((row) =>
  Array.isArray(row?.insert) ? row.insert : [],
);
const browserHalf = browserHalfRows.find((row) => row?.id === 'chat-code-interpreter-ui');
check(browserHalf !== undefined, 'cordis.patch.yml must insert the chat-code-interpreter-ui row');
check(
  browserHalf?.name === 'dsh-chat-code-interpreter',
  'the browser-half row must name the package',
);
check(
  browserHalf?.config?.installTool === false,
  'the browser-half row must set installTool: false so the tool stays Chat-only',
);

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
  await checkDetail(language, locale.meta?.detail);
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

// The storefront tile consumed by the awesome-dsh-plugin listing: that listing
// only draws GitHub-hosted raster images and falls back to the owner's GitHub
// avatar when an entry declares no icon, so the PNG is committed here instead
// of leaving the SVG as the only artwork. It is repository metadata, not
// package content, which is why `files` leaves it out; keep it a decodable
// 180x180 PNG so the market's 16-40px rows stay sharp.
const tilePath = join(root, 'assets', 'icon-180.png');
check(await exists(tilePath), 'missing storefront tile: assets/icon-180.png');
if (await exists(tilePath)) {
  const tile = await readFile(tilePath);
  check(
    tile.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'assets/icon-180.png must be a PNG',
  );
  check(tile.length <= 256 * 1024, 'assets/icon-180.png must stay under 256 KiB');
  check(
    tile.toString('ascii', 12, 16) === 'IHDR',
    'assets/icon-180.png must start with an IHDR chunk',
  );
  if (tile.length >= 24 && tile.toString('ascii', 12, 16) === 'IHDR') {
    const width = tile.readUInt32BE(16);
    const height = tile.readUInt32BE(20);
    check(
      width === 180 && height === 180,
      `assets/icon-180.png must be 180x180 (got ${width}x${height})`,
    );
  }
}

const distDir = join(root, 'dist');
if (await exists(distDir)) {
  const allowed = new Set(['@pydantic/monty', '@pydantic/monty/node']);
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

  // Published types must stay self-contained too: a `.d.ts` that imports a
  // `@deepseek-ai/*` package would only type-check for someone who installed
  // the Host, so the mirrored contracts are the package boundary.
  const dshSpecifier = /\bfrom\s*['"]@deepseek-ai\/|\bimport\s*\(\s*['"]@deepseek-ai\//u;
  for (const file of await walkSuffix(distDir, '.d.ts')) {
    const source = await readFile(file, 'utf8');
    if (dshSpecifier.test(source)) {
      failures.push(
        `${relative(root, file)} references a DSH package; mirror Host shapes in src/dsh/contracts.ts`,
      );
    }
  }
}

// The card is served verbatim, so its package identity, slot key, and dependency
// rules are checked on the shipped text instead of on a build artifact.
const clientPath = join(root, 'client', 'client.js');
if (await exists(clientPath)) {
  const clientSource = await readFile(clientPath, 'utf8');
  check(
    clientSource.includes("id: 'dsh-chat-code-interpreter'"),
    'client/client.js must register the module under the package name',
  );
  check(
    clientSource.includes("'run_python'"),
    'client/client.js must claim the run_python toolview',
  );
  check(
    !clientSource.includes('@deepseek-ai/'),
    'client/client.js must not load a Harness client package',
  );
}

if (checkTarball) {
  const pack = npmPack();
  const shipped = new Set(pack.files.map((entry) => entry.path));
  for (const file of ['package.json', ...required]) {
    check(shipped.has(file), `the tarball does not carry ${file}`);
  }
  for (const entry of shipped) {
    check(
      !/^(?:src|tests|scripts|node_modules)\//u.test(entry),
      `the tarball must not carry ${entry}`,
    );
  }
  tarballSummary = `${shipped.size} files, ${(pack.unpackedSize / 1e6).toFixed(1)} MB unpacked`;
}

if (failures.length > 0) {
  console.error('check-package: FAILED');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(
  `check-package: ok (${required.length} files, ${notes.length === 0 ? 'no dist' : notes[0]})`,
);
if (tarballSummary !== null) console.log(`check-package: tarball ok (${tarballSummary})`);
