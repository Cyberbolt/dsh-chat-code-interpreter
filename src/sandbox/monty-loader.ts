/**
 * Lazy access to the Monty JavaScript API.
 *
 * Loading `@pydantic/monty` loads a native addon. The plugin loads it on the
 * first tool call, never at activation, so an installed plugin whose platform
 * binary package is missing still mounts and reports the problem when used.
 * @module dsh-chat-code-interpreter/monty-loader
 */

import type { Monty, MontyOptions } from '@pydantic/monty';
import type { MountDir, MountDirOptions } from '@pydantic/monty/node';
import { messageOf } from '../core/text.js';

/** The Monty entry points the sandbox uses. */
export interface MontyModule {
  /** Pool of crash-isolated worker subprocesses. */
  readonly Monty: { create(options?: MontyOptions): Promise<Monty> };
  /** Host-directory mount used for the private scratch directory. */
  readonly MountDir: new (options: MountDirOptions) => MountDir;
}

let cached: Promise<MontyModule> | undefined;

/**
 * Load and cache the Monty module.
 * @returns the module entry points.
 * @throws {Error} when the native addon or platform binary cannot be loaded.
 */
export function loadMonty(): Promise<MontyModule> {
  cached ??= Promise.all([import('@pydantic/monty'), import('@pydantic/monty/node')])
    .then(([core, nodeModule]) => ({
      Monty: core.Monty,
      MountDir: nodeModule.MountDir,
    }))
    .catch((error: unknown) => {
      cached = undefined;
      throw new Error(`could not load @pydantic/monty: ${messageOf(error)}`, { cause: error });
    });
  return cached;
}
