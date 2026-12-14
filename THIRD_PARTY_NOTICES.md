# Third-party notices

This package does not vendor third-party source code. It depends on the
packages below, which are installed separately and carry their own licenses.

## Runtime dependencies

| Package                                                            | Version | License                             | Notes                                                                                                                                                    |
| ------------------------------------------------------------------ | ------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@pydantic/monty`](https://www.npmjs.com/package/@pydantic/monty) | 1.7.0   | MIT AND Python-2.0.1 AND Apache-2.0 | Sandboxed Python interpreter. The `monty` worker executable and the native binding are installed through its own optionalDependencies platform packages. |

DeepSeek Harness itself is not redistributed by this package and is not a
dependency: the plugin mirrors the public Host shapes it consumes in
`src/dsh/contracts.ts` and `src/dsh/paths.ts`, so the running Harness supplies
every API at runtime.

## Development dependencies

TypeScript, Vitest, ESLint, Prettier, `yaml`, `semver`, and the
`@deepseek-ai/*` packages used to verify the mirrored contracts are
development-only and never reach a user's profile.
