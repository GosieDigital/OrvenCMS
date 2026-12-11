import { z } from 'zod';
import { CONTENT_LIMITS } from './limits.js';
import { isJsonValue, type JsonObject, type JsonValue } from './json.js';

/**
 * Definition contracts of the content engine. Definitions are plain JSON data
 * (except optional block migration functions), so they can be described to the
 * admin, versioned, exported and – later – stored for admin-created schemas.
 */

export const fieldNameSchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,63}$/, 'Field names are camelCase and start with a letter');

export const definitionNameSchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,63}$/, 'Names are camelCase and start with a letter');

/** Block and component identifiers, e.g. `hero`, `featured-dishes`, `seo`. */
export const blockTypeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase kebab-case, e.g. "featured-dishes"')
  .max(64);

const jsonValueSchema = z.custom<JsonValue>(
  (value) => isJsonValue(value, CONTENT_LIMITS.maxJsonFieldDepth),
  'Expected plain JSON',
);

/** Show or require a field only when a sibling field matches. */
export const fieldConditionSchema = z
  .strictObject({
    field: fieldNameSchema,
    equals: jsonValueSchema.optional(),
    notEquals: jsonValueSchema.optional(),
    in: z.array(jsonValueSchema).max(50).optional(),
    isSet: z.boolean().optional(),
  })
  .refine(
    (condition) =>
      [condition.equals, condition.notEquals, condition.in, condition.isSet].filter(
        (operator) => operator !== undefined,
      ).length === 1,
    'A condition needs exactly one operator (equals, notEquals, in, isSet)',
  );
export type FieldCondition = z.infer<typeof fieldConditionSchema>;

/** Options every field supports, whatever its type. */
export const fieldBaseSchema = z.object({
  name: fieldNameSchema,
  type: z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/),
  label: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  required: z.boolean().optional(),
  defaultValue: jsonValueSchema.optional(),
  /** Value differs per locale (see LOCALIZATION.md). Defaults to true. */
  localized: z.boolean().optional(),
  /** Hidden in the editor (still stored and delivered). */
  hidden: z.boolean().optional(),
  /** Shown but not editable in the editor. Values are still validated. */
  readOnly: z.boolean().optional(),
  condition: fieldConditionSchema.optional(),
  /** Permission required to change the value, e.g. "content:publish". */
  access: z.strictObject({ update: z.string().regex(/^[a-z-]+:[a-z-]+$/) }).optional(),
});
export type FieldBase = z.infer<typeof fieldBaseSchema>;

/**
 * A field definition: the base options plus type-specific options, which the
 * field type validates when the definition is registered.
 */
export type FieldDefinition = FieldBase & Record<string, unknown>;

export const blockDefinitionSchema = z.object({
  type: blockTypeSchema,
  label: z.string().min(1).max(80),
  description: z.string().max(300).default(''),
  /** Icon name for the block picker (a Lucide/Material-style name). */
  icon: z.string().max(40).default('square'),
  /** Optional thumbnail URL or data URI for the block picker. */
  thumbnail: z.string().max(2048).optional(),
  category: z.string().max(40).default('General'),
  version: z.int().min(1).default(1),
  fields: z.array(z.looseObject({})).max(CONTENT_LIMITS.maxFields),
  /** Rendering hints delivered with each block (e.g. supported variants). */
  config: z.record(z.string(), jsonValueSchema).default({}),
  /** Permission needed to add or change this block, e.g. "content:publish". */
  permission: z
    .string()
    .regex(/^[a-z-]+:[a-z-]+$/)
    .optional(),
  /** Who registered it: "core", "gastronomy" or a plugin name. */
  source: z.string().max(214).default('core'),
});

/** Upgrades the data of one block instance from `version` to `version + 1`. */
export type BlockMigration = (data: JsonObject) => JsonObject;

export type BlockDefinitionInput = z.input<typeof blockDefinitionSchema> & {
  fields: FieldDefinition[];
  /** Keyed by the version they upgrade from. */
  migrations?: Record<number, BlockMigration>;
};
export type BlockDefinition = Omit<z.output<typeof blockDefinitionSchema>, 'fields'> & {
  fields: FieldDefinition[];
  migrations: Record<number, BlockMigration>;
};

export const componentDefinitionSchema = z.object({
  name: blockTypeSchema,
  label: z.string().min(1).max(80),
  description: z.string().max(300).default(''),
  icon: z.string().max(40).default('box'),
  category: z.string().max(40).default('General'),
  fields: z.array(z.looseObject({})).min(1).max(CONTENT_LIMITS.maxFields),
  source: z.string().max(214).default('core'),
});
export type ComponentDefinitionInput = z.input<typeof componentDefinitionSchema> & {
  fields: FieldDefinition[];
};
export type ComponentDefinition = Omit<z.output<typeof componentDefinitionSchema>, 'fields'> & {
  fields: FieldDefinition[];
};

export const SCOPE_LEVELS = ['organization', 'brand', 'location'] as const;
export type ScopeLevelName = (typeof SCOPE_LEVELS)[number];

export const contentTypeDefinitionSchema = z.object({
  name: definitionNameSchema,
  label: z.string().min(1).max(80),
  pluralLabel: z.string().min(1).max(80).optional(),
  description: z.string().max(500).default(''),
  icon: z.string().max(40).default('file'),
  /** Collection types have many entries (with slugs); single types one per scope and locale. */
  kind: z.enum(['collection', 'single']).default('collection'),
  /** Bump when fields change; stored with every entry. */
  version: z.int().min(1).default(1),
  fields: z.array(z.looseObject({})).max(CONTENT_LIMITS.maxFields),
  /** Allowed page templates; the first is the default. */
  templates: z.array(definitionNameSchema).max(50).default([]),
  /** Hierarchy levels entries may be attached to. */
  scopes: z
    .array(z.enum(SCOPE_LEVELS))
    .min(1)
    .default([...SCOPE_LEVELS]),
  /** Entries exist per locale (document-per-locale model). */
  localized: z.boolean().default(true),
  /** Offer frontend preview for drafts. */
  preview: z.boolean().default(true),
  source: z.string().max(214).default('core'),
});
export type ContentTypeDefinitionInput = z.input<typeof contentTypeDefinitionSchema> & {
  fields: FieldDefinition[];
};
export type ContentTypeDefinition = Omit<z.output<typeof contentTypeDefinitionSchema>, 'fields'> & {
  fields: FieldDefinition[];
};

const blockSeedSchema = z.strictObject({
  type: blockTypeSchema,
  data: z.record(z.string(), jsonValueSchema).default({}),
});

/**
 * Page templates give editors controlled flexibility: they constrain one
 * dynamic zone of a content type (allowed, required and default blocks, block
 * counts and ordering) and carry layout hints for the frontend.
 */
export const templateDefinitionSchema = z.object({
  name: definitionNameSchema,
  label: z.string().min(1).max(80),
  description: z.string().max(300).default(''),
  icon: z.string().max(40).default('layout'),
  /** Name of the dynamic zone field the template governs. */
  zone: fieldNameSchema.default('layout'),
  /**
   * Content types that offer this template in addition to the ones listing it.
   * Lets a module (e.g. gastronomy) add templates to a core content type.
   */
  contentTypes: z.array(definitionNameSchema).max(50).default([]),
  /** Block types allowed in the zone; omitted = everything the zone allows. */
  allowedBlocks: z.array(blockTypeSchema).max(200).optional(),
  /** Block types that must be present to publish. */
  requiredBlocks: z.array(blockTypeSchema).max(50).default([]),
  /** Blocks pre-filled when an entry is created with this template. */
  defaultBlocks: z.array(blockSeedSchema).max(50).default([]),
  /** Block types that may appear at most once. */
  uniqueBlocks: z.array(blockTypeSchema).max(50).default([]),
  /** If set, the first block must be one of these types. */
  firstBlock: z.array(blockTypeSchema).max(50).optional(),
  minBlocks: z.int().min(0).default(0),
  maxBlocks: z.int().min(1).max(CONTENT_LIMITS.maxBlocks).optional(),
  /** Layout hints delivered to frontends, e.g. { "width": "full" }. */
  layout: z.record(z.string(), jsonValueSchema).default({}),
  source: z.string().max(214).default('core'),
});
export type TemplateDefinitionInput = z.input<typeof templateDefinitionSchema>;
export type TemplateDefinition = z.output<typeof templateDefinitionSchema>;
