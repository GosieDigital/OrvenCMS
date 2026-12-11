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
import type { ContentModule } from '@orven/content';
import type { Logger } from '@orven/logger';
import semver from 'semver';
import {
  AVAILABLE_PLUGIN_CAPABILITIES,
  pluginManifestSchema,
  type PluginCapability,
  type PluginManifest,
  type PluginManifestInput,
} from './manifest.js';

/** Capability-gated view of the host offered to a plugin. */
export interface PluginContext<TEvents extends EventMap = EventMap, TConfig = unknown> {
  manifest: PluginManifest;
  /** Validated plugin configuration (see `OrvenPlugin.config`). */
  config: TConfig;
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

/** Minimal schema contract for plugin configuration (satisfied by Zod schemas). */
export interface PluginConfigSchema<TConfig = unknown> {
  safeParse(
    input: unknown,
  ):
    | { success: true; data: TConfig }
    | { success: false; error: { issues: Parameters<typeof toValidationIssues>[0] } };
}

export interface OrvenPlugin<TEvents extends EventMap = EventMap> {
  manifest: PluginManifest;
  /**
   * Configuration schema. The operator's configuration for this plugin is
   * validated before `setup` runs; invalid configuration aborts startup.
   */
  config?: PluginConfigSchema;
  /**
   * Declarative content schema contribution (custom fields, components,
   * blocks, templates, content types). Requires the `content:schema`
   * capability. Registered at composition time, before the registry is
   * sealed, so the schema is known before any request is served.
   */
  content?: ContentModule;
  setup(
    context: PluginContext<TEvents>,
  ): PluginLifecycle | undefined | Promise<PluginLifecycle | undefined>;
}

/** Validates the manifest eagerly so broken plugins fail at import time. */
export function definePlugin<TEvents extends EventMap = EventMap, TConfig = unknown>(definition: {
  manifest: PluginManifestInput;
  config?: PluginConfigSchema<TConfig>;
  content?: ContentModule;
  setup: (
    context: PluginContext<TEvents, TConfig>,
  ) => PluginLifecycle | undefined | Promise<PluginLifecycle | undefined>;
}): OrvenPlugin<TEvents> {
  const result = pluginManifestSchema.safeParse(definition.manifest);
  if (!result.success) {
    throw new ValidationError('Invalid plugin manifest', toValidationIssues(result.error.issues));
  }
  const manifest = result.data;
  if (definition.content) gate(manifest, 'content:schema');
  return {
    manifest,
    ...(definition.config && { config: definition.config }),
    ...(definition.content && { content: definition.content }),
    setup: definition.setup,
  };
}

/** Stable identifier of a plugin (`manifest.id`, falling back to the name). */
export const pluginId = (manifest: PluginManifest): string => manifest.id ?? manifest.name;

/**
 * Content modules contributed by plugins, for the central schema registry.
 * Fails when a plugin provides content without the `content:schema` capability.
 */
export function collectPluginContentModules(
  plugins: readonly Pick<OrvenPlugin, 'manifest' | 'content'>[],
): ContentModule[] {
  return plugins.flatMap((plugin) => {
    if (!plugin.content) return [];
    gate(plugin.manifest, 'content:schema');
    return [plugin.content];
  });
}

export interface PluginHostOptions<TEvents extends EventMap> {
  /** Version of the running OrvenCMS, checked against each manifest's `orven` range. */
  orvenVersion: string;
  logger: Logger;
  events: EventBus<TEvents>;
  /** Operator configuration per plugin id. */
  config?: Readonly<Record<string, unknown>>;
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
    const unavailable = manifest.capabilities.filter(
      (capability) => !AVAILABLE_PLUGIN_CAPABILITIES.includes(capability),
    );
    if (unavailable.length > 0) {
      throw new ConfigurationError(
        `Plugin "${manifest.name}" requires capabilities this OrvenCMS version does not provide: ${unavailable.join(', ')}`,
      );
    }
    byName.set(manifest.name, manifest);
  }

  const configs = new Map<string, unknown>();
  for (const plugin of plugins) {
    const id = pluginId(plugin.manifest);
    const raw = options.config?.[id];
    if (!plugin.config) {
      if (raw !== undefined) {
        throw new ConfigurationError(`Plugin "${id}" does not accept configuration`);
      }
      continue;
    }
    const parsed = plugin.config.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new ConfigurationError(
        `Invalid configuration for plugin "${id}"`,
        toValidationIssues(parsed.error.issues),
      );
    }
    configs.set(plugin.manifest.name, parsed.data);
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
            config: configs.get(manifest.name),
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
