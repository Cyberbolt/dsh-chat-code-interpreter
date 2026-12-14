import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Forbid imports that cross a layer boundary in the wrong direction.
 * The `files` scope keeps each rule on one directory; add new layers here.
 *
 * Every shipped layer also refuses `@deepseek-ai/*`: the plugin ships no
 * runtime dependency on the Host, so a Host shape belongs in
 * `src/dsh/contracts.ts` (or `src/dsh/paths.ts`) instead of an import.
 */
function restrictLayer(files, forbidden, message) {
  return {
    files,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbidden.map((group) => ({ group: [group], message })),
            {
              group: ['@deepseek-ai/*', '@deepseek-ai/**'],
              message:
                'Mirror the Host shape in src/dsh/contracts.ts; the shipped plugin must not import a DSH package.',
            },
          ],
        },
      ],
    },
  };
}

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  // Dependency direction: dsh <- core <- drafts/sandbox <- runtime <- tool <- plugin.
  restrictLayer(
    ['src/dsh/**/*.ts'],
    ['../*', '../**'],
    'dsh mirrors Host contracts and paths; it must not import another layer',
  ),
  restrictLayer(
    ['src/core/**/*.ts'],
    ['../drafts/*', '../sandbox/*', '../runtime/*', '../tool/*', '../plugin.js', '../index.js'],
    'core is the shared kernel; it must not import another layer',
  ),
  restrictLayer(
    ['src/drafts/**/*.ts'],
    ['../sandbox/*', '../runtime/*', '../tool/*', '../plugin.js', '../index.js'],
    'drafts may import only core and its own directory',
  ),
  restrictLayer(
    ['src/sandbox/**/*.ts'],
    ['../drafts/*', '../runtime/*', '../tool/*', '../plugin.js', '../index.js'],
    'sandbox may import only core and its own directory',
  ),
  restrictLayer(
    ['src/runtime/**/*.ts'],
    ['../sandbox/*', '../tool/*', '../plugin.js', '../index.js'],
    'runtime may import only core, drafts, and its own directory',
  ),
  restrictLayer(
    ['src/tool/**/*.ts'],
    ['../sandbox/*', '../drafts/*', '../plugin.js', '../index.js'],
    'tool may import only core, runtime, and its own directory',
  ),
  restrictLayer(
    ['src/index.ts'],
    ['./core/*', './drafts/*', './runtime/*', './sandbox/*', './tool/*'],
    'index.ts is the public entry and may import only plugin.ts',
  ),
  restrictLayer(
    ['src/plugin.ts'],
    ['./index.js'],
    'plugin.ts is the composition root; index.ts imports it, not the reverse',
  ),
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
      },
    },
  },
  // The browser half is hand-written JavaScript served verbatim to the page, so
  // it reads the browser globals directly and must never import a Harness
  // client package (those change without notice; the card owns its markup).
  {
    files: ['client/**/*.js'],
    languageOptions: {
      globals: {
        window: 'readonly',
        navigator: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
      },
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@deepseek-ai/*', '@deepseek-ai/**'],
              message:
                'The browser half must not load a Harness client package; draw with React and theme tokens.',
            },
          ],
        },
      ],
    },
  },
);
