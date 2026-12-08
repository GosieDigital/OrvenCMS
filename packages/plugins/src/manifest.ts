import semver from 'semver';
import { z } from 'zod';

/** What a plugin is allowed to use from the host. Checked at runtime. */
export const PLUGIN_CAPABILITIES = ['events:subscribe', 'events:emit'] as const;
export type PluginCapability = (typeof PLUGIN_CAPABILITIES)[number];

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

export const pluginManifestSchema = z.object({
  name: pluginNameSchema,
  version: versionSchema,
  displayName: z.string().max(100).optional(),
  description: z.string().max(500).optional(),
  /** Range of OrvenCMS versions the plugin is compatible with. */
  orven: rangeSchema,
  capabilities: z.array(z.enum(PLUGIN_CAPABILITIES)).default([]),
  permissions: z.array(z.enum(PLUGIN_PERMISSIONS)).default([]),
  /** Other plugins this plugin requires, by name → semver range. */
  dependencies: z.record(pluginNameSchema, rangeSchema).default({}),
});

export type PluginManifestInput = z.input<typeof pluginManifestSchema>;
export type PluginManifest = z.output<typeof pluginManifestSchema>;
