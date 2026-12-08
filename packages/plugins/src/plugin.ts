import {
  ConfigurationError,
  ForbiddenError,
  ValidationError,
  sortModules,
  toValidationIssues,
  type EventBus,
  type EventMap,
  type OrvenModule,
} from '@orven/core';
import type { Logger } from '@orven/logger';
import semver from 'semver';
import {
  pluginManifestSchema,
  type PluginCapability,
  type PluginManifest,
  type PluginManifestInput,
} from './manifest.js';

/** Capability-gated view of the host offered to a plugin. */
export interface PluginContext<TEvents extends EventMap = EventMap> {
  manifest: PluginManifest;
  logger: Logger;
  events: {
    on: EventBus<TEvents>['on'];
    emit: EventBus<TEvents>['emit'];
  };
}

export interface PluginLifecycle {
  start?(): void | Promise<void>;
  stop?(): void | Promise<void>;
}

export interface OrvenPlugin<TEvents extends EventMap = EventMap> {
  manifest: PluginManifest;
  setup(
    context: PluginContext<TEvents>,
  ): PluginLifecycle | undefined | Promise<PluginLifecycle | undefined>;
}

/** Validates the manifest eagerly so broken plugins fail at import time. */
export function definePlugin<TEvents extends EventMap = EventMap>(definition: {
  manifest: PluginManifestInput;
  setup: OrvenPlugin<TEvents>['setup'];
}): OrvenPlugin<TEvents> {
  const result = pluginManifestSchema.safeParse(definition.manifest);
  if (!result.success) {
    throw new ValidationError('Invalid plugin manifest', toValidationIssues(result.error.issues));
  }
  return { manifest: result.data, setup: definition.setup };
}

export interface PluginHostOptions<TEvents extends EventMap> {
  /** Version of the running OrvenCMS, checked against each manifest's `orven` range. */
  orvenVersion: string;
  logger: Logger;
  events: EventBus<TEvents>;
}

export const pluginModuleName = (name: string): string => `plugin:${name}`;

function gate(manifest: PluginManifest, capability: PluginCapability): void {
  if (!manifest.capabilities.includes(capability)) {
    throw new ForbiddenError(
      `Plugin "${manifest.name}" did not declare capability "${capability}"`,
    );
  }
}

/**
 * Validates a set of plugins (compatibility, dependencies, cycles) and turns
 * them into runtime modules. Plugins run in-process and are trusted code.
 */
export function createPluginModules<TEvents extends EventMap>(
  plugins: readonly OrvenPlugin<TEvents>[],
  options: PluginHostOptions<TEvents>,
): OrvenModule[] {
  const byName = new Map<string, PluginManifest>();
  for (const { manifest } of plugins) {
    if (byName.has(manifest.name)) {
      throw new ConfigurationError(`Plugin "${manifest.name}" is registered more than once`);
    }
    if (!semver.satisfies(options.orvenVersion, manifest.orven, { includePrerelease: true })) {
      throw new ConfigurationError(
        `Plugin "${manifest.name}" requires OrvenCMS ${manifest.orven}, running ${options.orvenVersion}`,
      );
    }
    byName.set(manifest.name, manifest);
  }

  for (const manifest of byName.values()) {
    for (const [dependency, range] of Object.entries(manifest.dependencies)) {
      const installed = byName.get(dependency);
      if (!installed) {
        throw new ConfigurationError(
          `Plugin "${manifest.name}" requires missing plugin "${dependency}"`,
        );
      }
      if (!semver.satisfies(installed.version, range, { includePrerelease: true })) {
        throw new ConfigurationError(
          `Plugin "${manifest.name}" requires "${dependency}" ${range}, found ${installed.version}`,
        );
      }
    }
  }

  const modules = plugins.map((plugin): OrvenModule => {
    const { manifest } = plugin;
    let lifecycle: PluginLifecycle | undefined;
    return {
      name: pluginModuleName(manifest.name),
      dependsOn: Object.keys(manifest.dependencies).map(pluginModuleName),
      async start() {
        const logger = options.logger.child({
          plugin: manifest.name,
          pluginVersion: manifest.version,
        });
        if (manifest.permissions.length > 0) {
          logger.warn('Plugin permissions are declarative and not enforced (no sandbox)', {
            permissions: manifest.permissions,
          });
        }
        lifecycle =
          (await plugin.setup({
            manifest,
            logger,
            events: {
              on: (type, handler) => {
                gate(manifest, 'events:subscribe');
                return options.events.on(type, handler);
              },
              emit: (type, payload) => {
                gate(manifest, 'events:emit');
                return options.events.emit(type, payload);
              },
            },
          })) ?? undefined;
        await lifecycle?.start?.();
      },
      async stop() {
        await lifecycle?.stop?.();
      },
    };
  });

  // Validates the dependency graph (cycles) before anything starts.
  sortModules(modules);
  return modules;
}
