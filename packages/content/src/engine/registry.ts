import {
  ConfigurationError,
  NotFoundError,
  ValidationError,
  toValidationIssues,
  type ValidationIssue,
} from '@orven/core';
import { isPermission } from '@orven/permissions';
import { z } from 'zod';
import {
  blockDefinitionSchema,
  componentDefinitionSchema,
  contentTypeDefinitionSchema,
  fieldBaseSchema,
  templateDefinitionSchema,
  type BlockDefinition,
  type BlockDefinitionInput,
  type ComponentDefinition,
  type ComponentDefinitionInput,
  type ContentTypeDefinition,
  type ContentTypeDefinitionInput,
  type FieldCondition,
  type FieldDefinition,
  type TemplateDefinition,
  type TemplateDefinitionInput,
} from './definitions.js';
import {
  BUILTIN_FIELD_TYPES,
  defaultIsEmpty,
  selectOptions,
  type ContentReference,
  type FieldTypeDefinition,
} from './fields.js';
import { isPlainObject, jsonByteLength, type JsonObject, type JsonValue } from './json.js';
import { CONTENT_LIMITS } from './limits.js';

/** One block inside a dynamic zone, as stored and delivered. */
export interface BlockInstance {
  /** Stable id, preserved across edits, reordering and publishing. */
  id: string;
  type: string;
  /** Schema version of the block definition the data conforms to. */
  version: number;
  data: JsonObject;
  /** Kept in the document but not delivered. */
  hidden?: boolean;
}

export const BLOCK_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const blockInstanceSchema = z.strictObject({
  id: z.string().regex(BLOCK_ID_PATTERN, 'Block ids are 1–64 characters [A-Za-z0-9_-]'),
  type: z.string().max(64),
  version: z.int().min(1),
  data: z.record(z.string(), z.unknown()),
  hidden: z.boolean().optional(),
});

/** A unit of definitions (core library, gastronomy, a plugin) registered together. */
export interface ContentModule {
  name: string;
  register(registry: SchemaRegistryBuilder): void;
}

export interface ReferenceTargetDefinition {
  name: string;
  label: string;
  source?: string;
}

export interface SchemaRegistryBuilder {
  registerFieldType(definition: FieldTypeDefinition): this;
  registerReferenceTarget(definition: ReferenceTargetDefinition): this;
  registerComponent(definition: ComponentDefinitionInput): this;
  registerBlock(definition: BlockDefinitionInput): this;
  registerContentType(definition: ContentTypeDefinitionInput): this;
  registerTemplate(definition: TemplateDefinitionInput): this;
  use(module: ContentModule): this;
  /** Validates every definition and cross-reference and returns the read-only registry. */
  seal(): SchemaRegistry;
}

export type ValidationMode = 'draft' | 'publish';

export interface EntryValidationResult {
  /** Normalized data (block versions upgraded, structure checked). */
  data: JsonObject;
  references: ContentReference[];
  /** Block types used, for block-level permission checks. */
  blockTypes: string[];
  issues: ValidationIssue[];
}

export interface DeliveryMigration {
  data: JsonObject;
  /** Blocks dropped because their type is no longer registered. */
  unavailableBlocks: { zone: string; id: string; type: string }[];
}

export interface SchemaRegistry {
  readonly contentTypes: readonly ContentTypeDefinition[];
  readonly blocks: readonly BlockDefinition[];
  readonly components: readonly ComponentDefinition[];
  readonly templates: readonly TemplateDefinition[];
  readonly referenceTargets: readonly ReferenceTargetDefinition[];
  getContentType(name: string): ContentTypeDefinition;
  findContentType(name: string): ContentTypeDefinition | undefined;
  getTemplate(name: string): TemplateDefinition | undefined;
  getBlock(type: string): BlockDefinition | undefined;
  getComponent(name: string): ComponentDefinition | undefined;
  /** Validates entry data without throwing. */
  validateEntry(
    contentType: string,
    data: unknown,
    options: { mode: ValidationMode; template?: string | null },
  ): EntryValidationResult;
  /** Like `validateEntry` but throws `ValidationError` when there are issues. */
  assertValidEntry(
    contentType: string,
    data: unknown,
    options: { mode: ValidationMode; template?: string | null },
  ): EntryValidationResult;
  /** Initial data for a new entry: field defaults and the template's default blocks. */
  createDefaults(contentType: string, template?: string | null): JsonObject;
  /** Upgrades stored data for delivery and drops blocks whose type no longer exists. */
  migrateForDelivery(contentType: string, data: JsonObject): DeliveryMigration;
  /** JSON description for editor generation and documentation. */
  describe(): RegistryDescription;
}

export interface RegistryDescription {
  limits: typeof CONTENT_LIMITS;
  fieldTypes: { type: string; label: string; description: string; kind: string; source: string }[];
  referenceTargets: ReferenceTargetDefinition[];
  components: ComponentDefinition[];
  blocks: Omit<BlockDefinition, 'migrations'>[];
  contentTypes: ContentTypeDefinition[];
  templates: TemplateDefinition[];
}

function newBlockId(): string {
  return globalThis.crypto.randomUUID();
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function conditionHolds(condition: FieldCondition | undefined, siblings: Record<string, unknown>) {
  if (!condition) return true;
  const value = siblings[condition.field];
  if (condition.equals !== undefined) return sameJson(value, condition.equals);
  if (condition.notEquals !== undefined) return !sameJson(value, condition.notEquals);
  if (condition.in !== undefined) return condition.in.some((option) => sameJson(value, option));
  if (condition.isSet !== undefined) return defaultIsEmpty(value) !== condition.isSet;
  return true;
}

function issuesOf(error: z.ZodError, path: (string | number)[]): ValidationIssue[] {
  return toValidationIssues(error.issues).map((issue) => ({
    path: [...path, ...issue.path],
    message: issue.message,
  }));
}

/** Creates an empty registry builder with the builtin field types. */
export function createSchemaRegistry(): SchemaRegistryBuilder {
  const fieldTypes = new Map<string, FieldTypeDefinition>();
  const referenceTargets = new Map<string, ReferenceTargetDefinition>();
  const rawComponents = new Map<string, ComponentDefinitionInput>();
  const rawBlocks = new Map<string, BlockDefinitionInput>();
  const rawContentTypes = new Map<string, ContentTypeDefinitionInput>();
  const rawTemplates = new Map<string, TemplateDefinitionInput>();
  const modules = new Set<string>();
  let sealed = false;

  const add = <T>(map: Map<string, T>, key: string, value: T, what: string) => {
    if (sealed)
      throw new ConfigurationError(`Cannot register ${what} "${key}": registry is sealed`);
    if (map.has(key)) throw new ConfigurationError(`Duplicate ${what} "${key}"`);
    map.set(key, value);
  };

  const builder: SchemaRegistryBuilder = {
    registerFieldType(definition) {
      add(fieldTypes, definition.type, definition, 'field type');
      return builder;
    },
    registerReferenceTarget(definition) {
      add(referenceTargets, definition.name, definition, 'reference target');
      return builder;
    },
    registerComponent(definition) {
      add(rawComponents, definition.name, definition, 'component');
      return builder;
    },
    registerBlock(definition) {
      add(rawBlocks, definition.type, definition, 'block');
      return builder;
    },
    registerContentType(definition) {
      add(rawContentTypes, definition.name, definition, 'content type');
      return builder;
    },
    registerTemplate(definition) {
      add(rawTemplates, definition.name, definition, 'template');
      return builder;
    },
    use(module) {
      if (modules.has(module.name)) {
        throw new ConfigurationError(`Content module "${module.name}" registered twice`);
      }
      modules.add(module.name);
      module.register(builder);
      return builder;
    },
    seal() {
      if (sealed) throw new ConfigurationError('Registry is already sealed');
      sealed = true;
      return sealRegistry({
        fieldTypes,
        referenceTargets,
        rawComponents,
        rawBlocks,
        rawContentTypes,
        rawTemplates,
      });
    },
  };
  for (const type of BUILTIN_FIELD_TYPES) builder.registerFieldType({ ...type, source: 'core' });
  builder.registerReferenceTarget({ name: 'media', label: 'Media asset', source: 'core' });
  builder.registerReferenceTarget({ name: 'entry', label: 'Content entry', source: 'core' });
  return builder;
}

interface RawDefinitions {
  fieldTypes: Map<string, FieldTypeDefinition>;
  referenceTargets: Map<string, ReferenceTargetDefinition>;
  rawComponents: Map<string, ComponentDefinitionInput>;
  rawBlocks: Map<string, BlockDefinitionInput>;
  rawContentTypes: Map<string, ContentTypeDefinitionInput>;
  rawTemplates: Map<string, TemplateDefinitionInput>;
}

type Owner = 'contentType' | 'component' | 'block';

function definitionError(problems: ValidationIssue[]): ConfigurationError {
  const summary = problems
    .slice(0, 5)
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  const more = problems.length > 5 ? ` (+${String(problems.length - 5)} more)` : '';
  return new ConfigurationError(`Invalid content schema definitions: ${summary}${more}`, problems);
}

function sealRegistry(raw: RawDefinitions): SchemaRegistry {
  const problems: ValidationIssue[] = [];
  const problem = (path: (string | number)[], message: string) => {
    problems.push({ path, message });
  };
  const parse = <S extends z.ZodType>(
    schema: S,
    value: unknown,
    path: (string | number)[],
  ): z.output<S> | undefined => {
    const result = schema.safeParse(value);
    if (!result.success) {
      problems.push(...issuesOf(result.error, path));
      return undefined;
    }
    return result.data;
  };

  // --- Field normalization (recursive) ----------------------------------
  const normalizeFields = (
    fields: readonly unknown[],
    path: (string | number)[],
    owner: Owner,
    topLevel: boolean,
  ): FieldDefinition[] => {
    const names = new Set<string>();
    const normalized: FieldDefinition[] = [];
    fields.forEach((input, index) => {
      const fieldPath = [...path, 'fields', index];
      const base = parse(fieldBaseSchema.loose(), input, fieldPath);
      if (!base) return;
      const type = raw.fieldTypes.get(base.type);
      if (!type) {
        problem([...fieldPath, 'type'], `Unknown field type "${base.type}"`);
        return;
      }
      const field = parse(
        z.strictObject({ ...fieldBaseSchema.shape, ...type.options }),
        input,
        fieldPath,
      ) as FieldDefinition | undefined;
      if (!field) return;
      if (names.has(field.name)) problem([...fieldPath, 'name'], `Duplicate field "${field.name}"`);
      names.add(field.name);
      if (field.access && !isPermission(field.access.update)) {
        problem([...fieldPath, 'access'], `Unknown permission "${field.access.update}"`);
      }
      if (type.kind === 'dynamicZone' && !(owner === 'contentType' && topLevel)) {
        problem(fieldPath, 'Dynamic zones are only allowed at the top level of content types');
      }
      if (type.kind === 'group' || type.kind === 'array') {
        field.fields = normalizeFields(field.fields as unknown[], fieldPath, owner, false);
      }
      if (type.kind === 'leaf' && type.value) {
        try {
          type.value(field);
        } catch (error) {
          problem(
            fieldPath,
            `Invalid options: ${error instanceof Error ? error.message : 'error'}`,
          );
        }
      }
      if (field.type === 'relationship' && !raw.referenceTargets.has(field.target as string)) {
        problem([...fieldPath, 'target'], `Unknown reference target "${String(field.target)}"`);
      }
      normalized.push(field);
    });
    for (const [index, field] of normalized.entries()) {
      if (field.condition && !names.has(field.condition.field)) {
        problem(
          [...path, 'fields', index, 'condition'],
          `Condition refers to unknown sibling field "${field.condition.field}"`,
        );
      }
    }
    return normalized;
  };

  const components = new Map<string, ComponentDefinition>();
  for (const [name, input] of raw.rawComponents) {
    const parsed = parse(componentDefinitionSchema, input, ['components', name]);
    if (parsed) {
      components.set(name, {
        ...parsed,
        fields: normalizeFields(input.fields, ['components', name], 'component', true),
      });
    }
  }

  const blocks = new Map<string, BlockDefinition>();
  for (const [type, input] of raw.rawBlocks) {
    const parsed = parse(blockDefinitionSchema, input, ['blocks', type]);
    if (!parsed) continue;
    if (parsed.permission !== undefined && !isPermission(parsed.permission)) {
      problem(['blocks', type, 'permission'], `Unknown permission "${parsed.permission}"`);
    }
    const migrations = input.migrations ?? {};
    for (const from of Object.keys(migrations).map(Number)) {
      if (!Number.isInteger(from) || from < 1 || from >= parsed.version) {
        problem(['blocks', type, 'migrations', from], 'Migrations must upgrade from 1..version-1');
      }
    }
    blocks.set(type, {
      ...parsed,
      fields: normalizeFields(input.fields, ['blocks', type], 'block', true),
      migrations,
    });
  }

  const contentTypes = new Map<string, ContentTypeDefinition>();
  for (const [name, input] of raw.rawContentTypes) {
    const parsed = parse(contentTypeDefinitionSchema, input, ['contentTypes', name]);
    if (parsed) {
      contentTypes.set(name, {
        ...parsed,
        fields: normalizeFields(input.fields, ['contentTypes', name], 'contentType', true),
      });
    }
  }

  const templates = new Map<string, TemplateDefinition>();
  for (const [name, input] of raw.rawTemplates) {
    const parsed = parse(templateDefinitionSchema, input, ['templates', name]);
    if (parsed) templates.set(name, parsed);
  }

  for (const [name, template] of templates) {
    for (const typeName of template.contentTypes) {
      const contentType = contentTypes.get(typeName);
      if (!contentType) {
        problem(['templates', name, 'contentTypes'], `Unknown content type "${typeName}"`);
      } else if (!contentType.templates.includes(name)) {
        contentType.templates = [...contentType.templates, name];
      }
    }
  }

  // --- Cross-references ---------------------------------------------------
  const walk = (
    fields: readonly FieldDefinition[],
    visit: (field: FieldDefinition, path: (string | number)[]) => void,
    path: (string | number)[],
  ) => {
    for (const field of fields) {
      visit(field, [...path, field.name]);
      if (Array.isArray(field.fields)) {
        walk(field.fields as FieldDefinition[], visit, [...path, field.name]);
      }
    }
  };
  const checkRefs = (fields: readonly FieldDefinition[], path: (string | number)[]) => {
    walk(
      fields,
      (field, fieldPath) => {
        if (field.type === 'component' && !components.has(field.component as string)) {
          problem(fieldPath, `Unknown component "${String(field.component)}"`);
        }
        if (field.type === 'dynamicZone') {
          for (const block of (field.blocks as string[] | undefined) ?? []) {
            if (!blocks.has(block)) problem(fieldPath, `Unknown block "${block}"`);
          }
        }
      },
      path,
    );
  };
  for (const [name, component] of components) checkRefs(component.fields, ['components', name]);
  for (const [type, block] of blocks) checkRefs(block.fields, ['blocks', type]);
  for (const [name, contentType] of contentTypes) {
    checkRefs(contentType.fields, ['contentTypes', name]);
    for (const template of contentType.templates) {
      const definition = templates.get(template);
      if (!definition) {
        problem(['contentTypes', name, 'templates'], `Unknown template "${template}"`);
        continue;
      }
      const zone = contentType.fields.find((field) => field.name === definition.zone);
      if (zone?.type !== 'dynamicZone') {
        problem(
          ['contentTypes', name, 'templates'],
          `Template "${template}" needs a dynamic zone "${definition.zone}"`,
        );
      }
    }
  }
  for (const [name, template] of templates) {
    const used = [
      ...(template.allowedBlocks ?? []),
      ...template.requiredBlocks,
      ...template.uniqueBlocks,
      ...(template.firstBlock ?? []),
      ...template.defaultBlocks.map((block) => block.type),
    ];
    for (const block of used) {
      if (!blocks.has(block)) problem(['templates', name], `Unknown block "${block}"`);
    }
  }

  // Component graph: no cycles, bounded depth.
  const componentDepth = new Map<string, number>();
  const depthOf = (name: string, stack: string[]): number => {
    const known = componentDepth.get(name);
    if (known !== undefined) return known;
    if (stack.includes(name)) {
      problem(['components', name], `Component cycle: ${[...stack, name].join(' → ')}`);
      return Number.POSITIVE_INFINITY;
    }
    const component = components.get(name);
    if (!component) return 0;
    let deepest = 0;
    walk(
      component.fields,
      (field) => {
        if (field.type === 'component') {
          deepest = Math.max(deepest, depthOf(field.component as string, [...stack, name]));
        }
      },
      [],
    );
    const depth = deepest + 1;
    componentDepth.set(name, depth);
    return depth;
  };
  for (const name of components.keys()) {
    const depth = depthOf(name, []);
    if (Number.isFinite(depth) && depth > CONTENT_LIMITS.maxComponentDepth) {
      problem(
        ['components', name],
        `Components may nest at most ${String(CONTENT_LIMITS.maxComponentDepth)} levels`,
      );
    }
  }

  if (problems.length > 0) throw definitionError(problems);

  const registry = createSealedRegistry({
    fieldTypes: raw.fieldTypes,
    referenceTargets: raw.referenceTargets,
    components,
    blocks,
    contentTypes,
    templates,
  });

  // Template default blocks must themselves be valid drafts.
  for (const [name, template] of templates) {
    for (const [index, seed] of template.defaultBlocks.entries()) {
      const block = blocks.get(seed.type);
      if (!block) continue;
      const state = newState('draft');
      validateObjectWith(
        registry.internals,
        block.fields,
        seed.data,
        ['templates', name, 'defaultBlocks', index],
        1,
        state,
      );
      problems.push(...state.issues);
    }
  }
  if (problems.length > 0) throw definitionError(problems);
  return registry.public;
}

// ---------------------------------------------------------------------------
// Validation of entry data
// ---------------------------------------------------------------------------

interface Internals {
  fieldTypes: Map<string, FieldTypeDefinition>;
  referenceTargets: Map<string, ReferenceTargetDefinition>;
  components: Map<string, ComponentDefinition>;
  blocks: Map<string, BlockDefinition>;
  contentTypes: Map<string, ContentTypeDefinition>;
  templates: Map<string, TemplateDefinition>;
}

interface ValidationState {
  mode: ValidationMode;
  issues: ValidationIssue[];
  references: ContentReference[];
  blockTypes: Set<string>;
  template: TemplateDefinition | undefined;
}

function newState(mode: ValidationMode, template?: TemplateDefinition): ValidationState {
  return { mode, issues: [], references: [], blockTypes: new Set(), template };
}

function isEmptyValue(type: FieldTypeDefinition | undefined, value: unknown): boolean {
  return (type?.isEmpty ?? defaultIsEmpty)(value);
}

function validateObjectWith(
  internals: Internals,
  fields: readonly FieldDefinition[],
  value: unknown,
  path: (string | number)[],
  depth: number,
  state: ValidationState,
): JsonObject {
  if (depth > CONTENT_LIMITS.maxDepth) {
    state.issues.push({
      path,
      message: `Content is nested deeper than ${String(CONTENT_LIMITS.maxDepth)} levels`,
    });
    return {};
  }
  if (!isPlainObject(value)) {
    state.issues.push({ path, message: 'Expected an object' });
    return {};
  }
  const known = new Set(fields.map((field) => field.name));
  for (const key of Object.keys(value)) {
    if (!known.has(key)) state.issues.push({ path: [...path, key], message: 'Unknown field' });
  }
  const output: JsonObject = {};
  for (const field of fields) {
    const fieldPath = [...path, field.name];
    const type = internals.fieldTypes.get(field.type);
    const raw = value[field.name];
    const active = conditionHolds(field.condition, value);
    if (raw === undefined || raw === null) {
      if (raw === null) output[field.name] = null;
      if (state.mode === 'publish' && field.required === true && active) {
        state.issues.push({ path: fieldPath, message: 'Required' });
      }
      continue;
    }
    const normalized = validateValue(internals, field, type, raw, fieldPath, depth, state);
    if (normalized === undefined) continue;
    output[field.name] = normalized;
    if (
      state.mode === 'publish' &&
      field.required === true &&
      active &&
      isEmptyValue(type, normalized)
    ) {
      state.issues.push({ path: fieldPath, message: 'Required' });
    }
  }
  return output;
}

function validateList(
  internals: Internals,
  fields: readonly FieldDefinition[],
  raw: unknown,
  limits: { minItems?: number; maxItems?: number },
  path: (string | number)[],
  depth: number,
  state: ValidationState,
): JsonValue[] | undefined {
  if (!Array.isArray(raw)) {
    state.issues.push({ path, message: 'Expected a list' });
    return undefined;
  }
  const max = Math.min(
    limits.maxItems ?? CONTENT_LIMITS.maxArrayItems,
    CONTENT_LIMITS.maxArrayItems,
  );
  if (raw.length > max) state.issues.push({ path, message: `At most ${String(max)} items` });
  if (state.mode === 'publish' && limits.minItems !== undefined && raw.length < limits.minItems) {
    state.issues.push({ path, message: `At least ${String(limits.minItems)} items` });
  }
  return raw
    .slice(0, max)
    .map((item, index) =>
      validateObjectWith(internals, fields, item, [...path, index], depth + 1, state),
    );
}

function validateValue(
  internals: Internals,
  field: FieldDefinition,
  type: FieldTypeDefinition | undefined,
  raw: unknown,
  path: (string | number)[],
  depth: number,
  state: ValidationState,
): JsonValue | undefined {
  if (!type) {
    state.issues.push({ path, message: `Unknown field type "${field.type}"` });
    return undefined;
  }
  switch (type.kind) {
    case 'leaf': {
      const schema = type.value?.(field) ?? z.unknown();
      const result = schema.safeParse(raw);
      if (!result.success) {
        state.issues.push(...issuesOf(result.error, path));
        return undefined;
      }
      for (const reference of type.references?.(field, result.data) ?? []) {
        state.references.push({ ...reference, path });
      }
      return result.data as JsonValue;
    }
    case 'group':
      return validateObjectWith(
        internals,
        field.fields as FieldDefinition[],
        raw,
        path,
        depth + 1,
        state,
      );
    case 'array':
      return validateList(
        internals,
        field.fields as FieldDefinition[],
        raw,
        field as { minItems?: number; maxItems?: number },
        path,
        depth,
        state,
      );
    case 'component': {
      const component = internals.components.get(field.component as string);
      if (!component) {
        state.issues.push({ path, message: `Unknown component "${String(field.component)}"` });
        return undefined;
      }
      if (field.repeatable === true) {
        return validateList(
          internals,
          component.fields,
          raw,
          field as { minItems?: number; maxItems?: number },
          path,
          depth,
          state,
        );
      }
      return validateObjectWith(internals, component.fields, raw, path, depth + 1, state);
    }
    case 'dynamicZone':
      return validateZone(internals, field, raw, path, depth, state) as unknown as JsonValue;
  }
}

/** Applies block migrations from the stored version up to the current one. */
export function migrateBlockData(
  block: BlockDefinition,
  version: number,
  data: JsonObject,
): JsonObject {
  let current = data;
  for (let from = version; from < block.version; from += 1) {
    const migration = block.migrations[from];
    if (migration) current = migration(structuredClone(current));
  }
  return current;
}

function validateZone(
  internals: Internals,
  field: FieldDefinition,
  raw: unknown,
  path: (string | number)[],
  depth: number,
  state: ValidationState,
): BlockInstance[] | undefined {
  if (!Array.isArray(raw)) {
    state.issues.push({ path, message: 'Expected a list of blocks' });
    return undefined;
  }
  const template = state.template?.zone === field.name ? state.template : undefined;
  const zoneAllowed = field.blocks as string[] | undefined;
  const maxBlocks = Math.min(
    (field.maxBlocks as number | undefined) ?? CONTENT_LIMITS.defaultMaxBlocks,
    template?.maxBlocks ?? CONTENT_LIMITS.maxBlocks,
  );
  if (raw.length > maxBlocks) {
    state.issues.push({ path, message: `At most ${String(maxBlocks)} blocks` });
    return undefined;
  }
  const minBlocks = Math.max(
    (field.minBlocks as number | undefined) ?? 0,
    template?.minBlocks ?? 0,
  );
  if (state.mode === 'publish' && raw.length < minBlocks) {
    state.issues.push({ path, message: `At least ${String(minBlocks)} blocks` });
  }

  const ids = new Set<string>();
  const output: BlockInstance[] = [];
  raw.forEach((candidate, index) => {
    const blockPath = [...path, index];
    const parsed = blockInstanceSchema.safeParse(candidate);
    if (!parsed.success) {
      state.issues.push(...issuesOf(parsed.error, blockPath));
      return;
    }
    const instance = parsed.data;
    if (ids.has(instance.id)) {
      state.issues.push({
        path: [...blockPath, 'id'],
        message: `Duplicate block id "${instance.id}"`,
      });
    }
    ids.add(instance.id);
    const block = internals.blocks.get(instance.type);
    if (!block) {
      state.issues.push({
        path: [...blockPath, 'type'],
        message: `Unknown block type "${instance.type}"`,
      });
      return;
    }
    if (zoneAllowed && !zoneAllowed.includes(block.type)) {
      state.issues.push({
        path: [...blockPath, 'type'],
        message: `Block "${block.type}" is not allowed here`,
      });
      return;
    }
    if (template?.allowedBlocks && !template.allowedBlocks.includes(block.type)) {
      state.issues.push({
        path: [...blockPath, 'type'],
        message: `Block "${block.type}" is not allowed by the "${template.name}" template`,
      });
      return;
    }
    if (instance.version > block.version) {
      state.issues.push({
        path: [...blockPath, 'version'],
        message: `Block "${block.type}" version ${String(instance.version)} is newer than the registered version ${String(block.version)}`,
      });
      return;
    }
    const data = migrateBlockData(block, instance.version, instance.data as JsonObject);
    state.blockTypes.add(block.type);
    output.push({
      id: instance.id,
      type: block.type,
      version: block.version,
      data: validateObjectWith(
        internals,
        block.fields,
        data,
        [...blockPath, 'data'],
        depth + 1,
        state,
      ),
      ...(instance.hidden === true ? { hidden: true } : {}),
    });
  });

  if (template) {
    for (const unique of template.uniqueBlocks) {
      if (output.filter((block) => block.type === unique).length > 1) {
        state.issues.push({ path, message: `Block "${unique}" may appear only once` });
      }
    }
    if (state.mode === 'publish') {
      for (const required of template.requiredBlocks) {
        if (!output.some((block) => block.type === required && block.hidden !== true)) {
          state.issues.push({
            path,
            message: `The "${template.name}" template requires a "${required}" block`,
          });
        }
      }
      const first = output.find((block) => block.hidden !== true);
      if (template.firstBlock && first && !template.firstBlock.includes(first.type)) {
        state.issues.push({
          path,
          message: `The first block must be one of: ${template.firstBlock.join(', ')}`,
        });
      }
    }
  }
  return output;
}

function createSealedRegistry(internals: Internals): {
  public: SchemaRegistry;
  internals: Internals;
} {
  const getContentType = (name: string): ContentTypeDefinition => {
    const contentType = internals.contentTypes.get(name);
    if (!contentType) throw new NotFoundError('Content type', name);
    return contentType;
  };
  const resolveTemplate = (
    contentType: ContentTypeDefinition,
    template: string | null | undefined,
    path: (string | number)[],
    issues: ValidationIssue[],
  ): TemplateDefinition | undefined => {
    if (template === null || template === undefined) {
      if (contentType.templates.length > 0) {
        issues.push({
          path,
          message: `A template is required (${contentType.templates.join(', ')})`,
        });
      }
      return undefined;
    }
    if (!contentType.templates.includes(template)) {
      issues.push({
        path,
        message: `Template "${template}" is not available for ${contentType.name}`,
      });
      return undefined;
    }
    return internals.templates.get(template);
  };

  const validateEntry: SchemaRegistry['validateEntry'] = (name, data, options) => {
    const contentType = getContentType(name);
    const issues: ValidationIssue[] = [];
    const size = jsonByteLength(data ?? null);
    if (size > CONTENT_LIMITS.maxEntryBytes) {
      return {
        data: {},
        references: [],
        blockTypes: [],
        issues: [
          { path: [], message: `Content exceeds ${String(CONTENT_LIMITS.maxEntryBytes)} bytes` },
        ],
      };
    }
    const template = resolveTemplate(contentType, options.template, ['template'], issues);
    const state = newState(options.mode, template);
    state.issues.push(...issues);
    const normalized = validateObjectWith(internals, contentType.fields, data, ['data'], 1, state);
    return {
      data: normalized,
      references: state.references,
      blockTypes: [...state.blockTypes],
      issues: state.issues,
    };
  };

  const registry: SchemaRegistry = {
    contentTypes: Object.freeze([...internals.contentTypes.values()]),
    blocks: Object.freeze([...internals.blocks.values()]),
    components: Object.freeze([...internals.components.values()]),
    templates: Object.freeze([...internals.templates.values()]),
    referenceTargets: Object.freeze([...internals.referenceTargets.values()]),
    getContentType,
    findContentType: (name) => internals.contentTypes.get(name),
    getTemplate: (name) => internals.templates.get(name),
    getBlock: (type) => internals.blocks.get(type),
    getComponent: (name) => internals.components.get(name),
    validateEntry,
    assertValidEntry(name, data, options) {
      const result = validateEntry(name, data, options);
      if (result.issues.length > 0) {
        throw new ValidationError(`Invalid ${name} content`, result.issues);
      }
      return result;
    },
    createDefaults(name, templateName) {
      const contentType = getContentType(name);
      const template = templateName ? internals.templates.get(templateName) : undefined;
      const data: JsonObject = {};
      for (const field of contentType.fields) {
        if (field.defaultValue !== undefined)
          data[field.name] = structuredClone(field.defaultValue);
        if (field.type === 'dynamicZone') {
          const seeds = template?.zone === field.name ? template.defaultBlocks : [];
          data[field.name] = seeds.map((seed) => ({
            id: newBlockId(),
            type: seed.type,
            version: internals.blocks.get(seed.type)?.version ?? 1,
            data: structuredClone(seed.data),
          }));
        }
      }
      return data;
    },
    migrateForDelivery(name, data) {
      const contentType = getContentType(name);
      const output: JsonObject = { ...data };
      const unavailableBlocks: DeliveryMigration['unavailableBlocks'] = [];
      for (const field of contentType.fields) {
        if (field.type !== 'dynamicZone' || !Array.isArray(data[field.name])) continue;
        const blocks = data[field.name] as unknown as BlockInstance[];
        output[field.name] = blocks.flatMap((instance) => {
          if (instance.hidden === true) return [];
          const block = internals.blocks.get(instance.type);
          if (!block) {
            unavailableBlocks.push({ zone: field.name, id: instance.id, type: instance.type });
            return [];
          }
          return [
            {
              id: instance.id,
              type: instance.type,
              version: block.version,
              data: migrateBlockData(block, instance.version, instance.data),
            },
          ];
        });
      }
      return { data: output, unavailableBlocks };
    },
    describe() {
      return {
        limits: CONTENT_LIMITS,
        fieldTypes: [...internals.fieldTypes.values()].map((type) => ({
          type: type.type,
          label: type.label,
          description: type.description,
          kind: type.kind,
          source: type.source ?? 'core',
        })),
        referenceTargets: [...internals.referenceTargets.values()],
        components: [...internals.components.values()],
        blocks: [...internals.blocks.values()].map(
          ({ migrations: _migrations, ...block }) => block,
        ),
        contentTypes: [...internals.contentTypes.values()],
        templates: [...internals.templates.values()],
      };
    },
  };
  return { public: registry, internals };
}

export { selectOptions };
