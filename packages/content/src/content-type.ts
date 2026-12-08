import { ValidationError, toValidationIssues } from '@orven/core';
import { z } from 'zod';
import { localizedSchema } from './localization.js';

const identifierSchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,63}$/, 'Identifiers must be camelCase and start with a letter');

const fieldBase = {
  name: identifierSchema,
  label: z.string().min(1).max(120).optional(),
  required: z.boolean().default(false),
  localized: z.boolean().default(false),
};

/** Field definitions are data, so content models can be stored and exchanged. */
export const fieldDefinitionSchema = z.discriminatedUnion('type', [
  z.object({
    ...fieldBase,
    type: z.literal('text'),
    maxLength: z.int().positive().max(10_000).default(255),
  }),
  z.object({
    ...fieldBase,
    type: z.literal('longText'),
    maxLength: z.int().positive().max(1_000_000).default(50_000),
  }),
  z.object({
    ...fieldBase,
    type: z.literal('number'),
    min: z.number().optional(),
    max: z.number().optional(),
    integer: z.boolean().default(false),
  }),
  z.object({ ...fieldBase, type: z.literal('boolean') }),
  z.object({ ...fieldBase, type: z.literal('date') }),
  z.object({
    ...fieldBase,
    type: z.literal('select'),
    options: z.array(z.string().min(1)).min(1),
    multiple: z.boolean().default(false),
  }),
  z.object({
    ...fieldBase,
    type: z.literal('reference'),
    to: identifierSchema,
    multiple: z.boolean().default(false),
  }),
  z.object({ ...fieldBase, type: z.literal('media'), multiple: z.boolean().default(false) }),
]);

export type FieldDefinitionInput = z.input<typeof fieldDefinitionSchema>;
export type FieldDefinition = z.output<typeof fieldDefinitionSchema>;
export type FieldType = FieldDefinition['type'];

export const contentTypeDefinitionSchema = z
  .object({
    name: identifierSchema,
    label: z.string().min(1).max(120),
    description: z.string().max(1000).optional(),
    fields: z.array(fieldDefinitionSchema).min(1),
  })
  .superRefine((definition, context) => {
    const seen = new Set<string>();
    definition.fields.forEach((field, index) => {
      if (seen.has(field.name)) {
        context.addIssue({
          code: 'custom',
          path: ['fields', index, 'name'],
          message: `Duplicate field name "${field.name}"`,
        });
      }
      seen.add(field.name);
    });
  });

export type ContentTypeDefinitionInput = z.input<typeof contentTypeDefinitionSchema>;
export type ContentTypeDefinition = z.output<typeof contentTypeDefinitionSchema>;

/** Validates and normalizes a content type definition (applies defaults). */
export function defineContentType(input: ContentTypeDefinitionInput): ContentTypeDefinition {
  const result = contentTypeDefinitionSchema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(
      'Invalid content type definition',
      toValidationIssues(result.error.issues),
    );
  }
  return result.data;
}

const idSchema = z.uuid();

function valueSchemaFor(field: FieldDefinition): z.ZodType {
  const many = (schema: z.ZodType, multiple: boolean): z.ZodType =>
    multiple ? z.array(schema) : schema;
  switch (field.type) {
    case 'text':
    case 'longText':
      return z.string().max(field.maxLength);
    case 'number': {
      let schema = field.integer ? z.int() : z.number();
      if (field.min !== undefined) schema = schema.min(field.min);
      if (field.max !== undefined) schema = schema.max(field.max);
      return schema;
    }
    case 'boolean':
      return z.boolean();
    case 'date':
      return z.iso.date();
    case 'select':
      return many(z.enum(field.options as [string, ...string[]]), field.multiple);
    case 'reference':
      return many(idSchema, field.multiple);
    case 'media':
      return many(idSchema, field.multiple);
  }
}

/** Builds the runtime validator for entries of a content type. */
export function compileEntrySchema(
  definition: ContentTypeDefinition,
): z.ZodType<Record<string, unknown>> {
  const shape: Record<string, z.ZodType> = {};
  for (const field of definition.fields) {
    const value = valueSchemaFor(field);
    const schema = field.localized ? localizedSchema(value) : value;
    shape[field.name] = field.required ? schema : schema.optional();
  }
  return z.strictObject(shape);
}

/** Validates entry data against a content type, throwing `ValidationError` on failure. */
export function validateEntry(
  definition: ContentTypeDefinition,
  data: unknown,
): Record<string, unknown> {
  const result = compileEntrySchema(definition).safeParse(data);
  if (!result.success) {
    throw new ValidationError(
      `Invalid "${definition.name}" entry`,
      toValidationIssues(result.error.issues),
    );
  }
  return result.data;
}
