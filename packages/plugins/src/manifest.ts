import semver from 'semver';
import { z } from 'zod';

/**
 * What a plugin is allowed to use from the host. Checked by the host when the
 * plugin uses the corresponding API (an accident guard, not a security
 * boundary: plugins are trusted in-process code, see ADR 0008).
 *
 * - `events:subscribe` / `events:emit`: domain event bus
 * - `content:schema`: contribute fields, components, blocks, templates and
 *   content types to the central schema registry
 * - `api:routes`, `admin:extensions`: reserved extension points, declared
 *   but not yet available (the host rejects plugins that rely on them)
 */
export const PLUGIN_CAPABILITIES = [
  'events:subscribe',
  'events:emit',
  'content:schema',
  'api:routes',
  'admin:extensions',
] as const;
export type PluginCapability = (typeof PLUGIN_CAPABILITIES)[number];

/** Capabilities whose host API exists in this version. */
export const AVAILABLE_PLUGIN_CAPABILITIES: readonly PluginCapability[] = [
  'events:subscribe',
  'events:emit',
  'content:schema',
];
/**
 * Permissions a plugin declares it needs (network, secrets, data access).
 * In 0.0.1 they are recorded and shown to operators but NOT enforced: plugins
 * run in-process with full Node.js privileges. See ADR 0008.
 */
export const PLUGIN_PERMISSIONS = [
  'network:outbound',
  'secrets:read',
  'content:read',
  'content:write',
] as const;
export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

const pluginNameSchema = z
  .string()
  .max(214)
  .regex(/^(?:@[a-z0-9-]+\/)?[a-z0-9][a-z0-9-]*$/, 'Plugin names follow npm package naming');

const versionSchema = z
  .string()
  .refine((value) => semver.valid(value) !== null, 'Expected a semantic version');
const rangeSchema = z
  .string()
  .refine((value) => semver.validRange(value) !== null, 'Expected a semver range such as "^0.0.1"');

const authorSchema = z.union([
  z.string().min(1).max(200),
  z.object({
    name: z.string().min(1).max(200),
    email: z.email().optional(),
    url: z.url().optional(),
  }),
]);

/** Stable plugin identifier, e.g. `com.example.allergen-badges`. */
const pluginIdSchema = z
  .string()
  .max(128)
  .regex(
    /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/,
    'Use lowercase letters, digits, "." and "-" (e.g. com.example.my-plugin)',
  );

export const pluginManifestSchema = z.object({
  /** Package name (npm naming). */
  name: pluginNameSchema,
  /** Stable identifier used for configuration and stored data. Defaults to the name. */
  id: pluginIdSchema.optional(),
  version: versionSchema,
  displayName: z.string().max(100).optional(),
  description: z.string().max(500).optional(),
  author: authorSchema.optional(),
  /** SPDX license expression, e.g. "Apache-2.0". */
  license: z
    .string()
    .max(100)
    .regex(/^[A-Za-z0-9.+\-() ]+$/, 'Expected an SPDX license expression')
    .optional(),
  homepage: z.url().optional(),
  /** Range of OrvenCMS versions the plugin is compatible with. */
  orven: rangeSchema,
  capabilities: z.array(z.enum(PLUGIN_CAPABILITIES)).default([]),
  permissions: z.array(z.enum(PLUGIN_PERMISSIONS)).default([]),
  /** Other plugins this plugin requires, by name → semver range. */
  dependencies: z.record(pluginNameSchema, rangeSchema).default({}),
});

export type PluginManifestInput = z.input<typeof pluginManifestSchema>;
export type PluginManifest = z.output<typeof pluginManifestSchema>;
