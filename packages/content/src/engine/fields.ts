import { z } from 'zod';
import { CONTENT_LIMITS } from './limits.js';
import { isJsonValue, jsonByteLength } from './json.js';
import {
  isRichTextEmpty,
  richTextSchema,
  richTextToPlainText,
  safeUrlSchema,
} from './rich-text.js';
import { blockTypeSchema, definitionNameSchema, type FieldDefinition } from './definitions.js';

/** A reference from content to another record, collected during validation. */
export interface ContentReference {
  /** Reference target, e.g. "dish", "location", "media", "entry". */
  target: string;
  id: string;
  /** For target "entry": allowed content types. */
  contentTypes?: readonly string[] | undefined;
  path: (string | number)[];
}

/**
 * Structural role of a field type. Leaf types validate a value; container
 * types hold nested fields and are traversed by the registry.
 */
export type FieldKind = 'leaf' | 'group' | 'array' | 'component' | 'dynamicZone';

/**
 * Contract for field types. The builtin types below use it, and plugins can
 * register additional leaf types (for example a "color" or "geo point" field)
 * through the schema registry.
 */
export interface FieldTypeDefinition {
  type: string;
  label: string;
  description: string;
  kind: FieldKind;
  /** Type-specific options, merged with the base options into a strict schema. */
  options: z.ZodRawShape;
  /** Value schema for leaf types (structure only; `required` is checked separately). */
  value?: (field: FieldDefinition) => z.ZodType;
  /** Whether a value counts as empty for `required`. Defaults to null/''/[] checks. */
  isEmpty?: (value: unknown) => boolean;
  /** References contained in a (valid) value. */
  references?: (field: FieldDefinition, value: unknown) => Omit<ContentReference, 'path'>[];
  source?: string;
}

const uuid = z.uuid();
const referenceValue = z.strictObject({ id: uuid });
const mediaValue = z.strictObject({ id: uuid, alt: z.string().max(300).optional() });

const optionList = z
  .array(
    z.union([
      z.string().min(1).max(100),
      z.strictObject({ value: z.string().min(1).max(100), label: z.string().min(1).max(120) }),
    ]),
  )
  .min(1)
  .max(200);

export function selectOptions(field: FieldDefinition): { value: string; label: string }[] {
  return (field.options as z.infer<typeof optionList>).map((option) =>
    typeof option === 'string' ? { value: option, label: option } : option,
  );
}

const manyRefs = (target: string) => (field: FieldDefinition, value: unknown) => {
  const items = (field.multiple === true ? value : [value]) as { id: string }[];
  const contentTypes = field.contentTypes as readonly string[] | undefined;
  return items.map((item) => ({
    target: target === '$field' ? (field.target as string) : target,
    id: item.id,
    contentTypes,
  }));
};

const nestedFields = z.array(z.looseObject({})).min(1).max(CONTENT_LIMITS.maxFields);

/** The builtin field types. */
export const BUILTIN_FIELD_TYPES: readonly FieldTypeDefinition[] = [
  {
    type: 'text',
    label: 'Text',
    description: 'Single line of text',
    kind: 'leaf',
    options: {
      minLength: z.int().min(0).optional(),
      maxLength: z.int().min(1).max(10_000).default(255),
      pattern: z.string().max(200).optional(),
    },
    value: (field) => {
      let schema = z.string().max(field.maxLength as number);
      if (typeof field.minLength === 'number') schema = schema.min(field.minLength);
      if (typeof field.pattern === 'string') schema = schema.regex(new RegExp(field.pattern, 'u'));
      return schema;
    },
  },
  {
    type: 'textarea',
    label: 'Textarea',
    description: 'Multiple lines of plain text',
    kind: 'leaf',
    options: { maxLength: z.int().min(1).max(100_000).default(5000) },
    value: (field) => z.string().max(field.maxLength as number),
  },
  {
    type: 'richText',
    label: 'Rich text',
    description: 'Formatted text stored as a structured document (no HTML)',
    kind: 'leaf',
    options: { maxLength: z.int().min(1).max(500_000).default(50_000) },
    value: (field) =>
      richTextSchema.refine(
        (document) => richTextToPlainText(document).length <= (field.maxLength as number),
        `Text is longer than ${String(field.maxLength)} characters`,
      ),
    isEmpty: isRichTextEmpty,
  },
  {
    type: 'number',
    label: 'Number',
    description: 'Integer or floating point number',
    kind: 'leaf',
    options: {
      min: z.number().optional(),
      max: z.number().optional(),
      integer: z.boolean().default(false),
    },
    value: (field) => {
      let schema = field.integer === true ? z.int() : z.number();
      if (typeof field.min === 'number') schema = schema.min(field.min);
      if (typeof field.max === 'number') schema = schema.max(field.max);
      return schema;
    },
  },
  {
    type: 'decimal',
    label: 'Decimal',
    description: 'Exact decimal number stored as a string, e.g. "12.50"',
    kind: 'leaf',
    options: { scale: z.int().min(0).max(6).default(2) },
    value: (field) =>
      z
        .string()
        .max(40)
        .regex(
          new RegExp(`^-?\\d{1,20}(\\.\\d{1,${String(field.scale)}})?$`),
          `Expected a decimal with at most ${String(field.scale)} decimal places`,
        ),
  },
  {
    type: 'boolean',
    label: 'Boolean',
    description: 'Yes / no',
    kind: 'leaf',
    options: {},
    value: () => z.boolean(),
    isEmpty: (value) => value === undefined || value === null,
  },
  {
    type: 'date',
    label: 'Date',
    description: 'Calendar date (YYYY-MM-DD)',
    kind: 'leaf',
    options: {},
    value: () => z.iso.date(),
  },
  {
    type: 'dateTime',
    label: 'Date and time',
    description: 'ISO 8601 timestamp with offset',
    kind: 'leaf',
    options: {},
    value: () => z.iso.datetime({ offset: true }),
  },
  {
    type: 'select',
    label: 'Select',
    description: 'One value from a list',
    kind: 'leaf',
    options: { options: optionList },
    value: (field) =>
      z.enum(selectOptions(field).map((option) => option.value) as [string, ...string[]]),
  },
  {
    type: 'multiSelect',
    label: 'Multi-select',
    description: 'Several values from a list',
    kind: 'leaf',
    options: { options: optionList, maxItems: z.int().min(1).max(200).optional() },
    value: (field) => {
      const values = selectOptions(field).map((option) => option.value) as [string, ...string[]];
      let schema = z.array(z.enum(values)).max(values.length);
      if (typeof field.maxItems === 'number') schema = schema.max(field.maxItems);
      return schema.refine((items) => new Set(items).size === items.length, 'Duplicate values');
    },
  },
  {
    type: 'email',
    label: 'Email',
    description: 'Email address',
    kind: 'leaf',
    options: {},
    value: () => z.email().max(320),
  },
  {
    type: 'url',
    label: 'URL',
    description: 'Link (http, https, mailto, tel or relative)',
    kind: 'leaf',
    options: {},
    value: () => safeUrlSchema,
  },
  {
    type: 'slug',
    label: 'Slug',
    description: 'URL segment, lowercase with dashes',
    kind: 'leaf',
    options: {},
    value: () =>
      z
        .string()
        .max(120)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, digits and dashes'),
  },
  {
    type: 'json',
    label: 'JSON',
    description: 'Free-form JSON data for developers (never executed)',
    kind: 'leaf',
    options: {
      maxBytes: z
        .int()
        .min(1)
        .max(CONTENT_LIMITS.maxJsonFieldBytes)
        .default(8 * 1024),
    },
    value: (field) =>
      z
        .unknown()
        .refine(
          (value) => isJsonValue(value, CONTENT_LIMITS.maxJsonFieldDepth),
          'Expected plain JSON data',
        )
        .refine(
          (value) => jsonByteLength(value) <= (field.maxBytes as number),
          `JSON value exceeds ${String(field.maxBytes)} bytes`,
        ),
  },
  {
    type: 'media',
    label: 'Media',
    description: 'Image or file from the media library',
    kind: 'leaf',
    options: {
      multiple: z.boolean().default(false),
      maxItems: z.int().min(1).max(CONTENT_LIMITS.maxArrayItems).optional(),
    },
    value: (field) =>
      field.multiple === true
        ? z
            .array(mediaValue)
            .max((field.maxItems as number | undefined) ?? CONTENT_LIMITS.maxArrayItems)
        : mediaValue,
    references: manyRefs('media'),
  },
  {
    type: 'relationship',
    label: 'Relationship',
    description: 'Reference to another record (dish, location, brand, entry, ...)',
    kind: 'leaf',
    options: {
      target: z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}$/),
      contentTypes: z.array(definitionNameSchema).max(50).optional(),
      multiple: z.boolean().default(false),
      maxItems: z.int().min(1).max(100).optional(),
    },
    value: (field) =>
      field.multiple === true
        ? z
            .array(referenceValue)
            .max((field.maxItems as number | undefined) ?? 100)
            .refine(
              (items) => new Set(items.map((item) => item.id)).size === items.length,
              'Duplicate references',
            )
        : referenceValue,
    references: manyRefs('$field'),
  },
  {
    type: 'group',
    label: 'Group',
    description: 'Inline group of fields',
    kind: 'group',
    options: { fields: nestedFields },
    isEmpty: (value) => value === undefined || value === null,
  },
  {
    type: 'array',
    label: 'Array',
    description: 'Repeatable list of items with the same fields',
    kind: 'array',
    options: {
      fields: nestedFields,
      minItems: z.int().min(0).optional(),
      maxItems: z.int().min(1).max(CONTENT_LIMITS.maxArrayItems).optional(),
    },
  },
  {
    type: 'component',
    label: 'Component',
    description: 'Reusable group of fields (single or repeatable)',
    kind: 'component',
    options: {
      component: blockTypeSchema,
      repeatable: z.boolean().default(false),
      minItems: z.int().min(0).optional(),
      maxItems: z.int().min(1).max(CONTENT_LIMITS.maxArrayItems).optional(),
    },
    isEmpty: (value) =>
      value === undefined || value === null || (Array.isArray(value) && value.length === 0),
  },
  {
    type: 'dynamicZone',
    label: 'Dynamic zone',
    description: 'Ordered list of blocks of different types (page builder)',
    kind: 'dynamicZone',
    options: {
      blocks: z.array(blockTypeSchema).max(200).optional(),
      minBlocks: z.int().min(0).optional(),
      maxBlocks: z.int().min(1).max(CONTENT_LIMITS.maxBlocks).optional(),
    },
  },
];

export function defaultIsEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '') ||
    (Array.isArray(value) && value.length === 0)
  );
}
