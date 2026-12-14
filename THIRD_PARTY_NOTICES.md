# Third-party notices

This package does not vendor third-party source code. It depends on the
packages below, which are installed separately and carry their own licenses.

## Runtime dependencies

| Package                                                                                    | Version     | License                             | Notes                                                                                                                                                    |
| ------------------------------------------------------------------------------------------ | ----------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@pydantic/monty`](https://www.npmjs.com/package/@pydantic/monty)                         | 1.7.0       | MIT AND Python-2.0.1 AND Apache-2.0 | Sandboxed Python interpreter. The `monty` worker executable and the native binding are installed through its own optionalDependencies platform packages. |
| [`@deepseek-ai/dsh-home-paths`](https://www.npmjs.com/package/@deepseek-ai/dsh-home-paths) | ^0.3.0-rc.1 | MIT                                 | Resolves the DeepSeek Harness home used for the staging cache.                                                                                           |

DeepSeek Harness itself is not redistributed by this package and is not a
dependency: the plugin imports its public types only, so the host supplies the
running Harness packages.

## Development dependencies

TypeScript, Vitest, ESLint, Prettier, `yaml`, and the type packages used for
compilation are development-only and never reach a user's profile.
