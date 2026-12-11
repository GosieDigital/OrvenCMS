import type {
  BlockDefinitionDto,
  BlockInstanceDto,
  ContentSchemaDto,
  ContentTypeDto,
  FieldDefinitionDto,
  JsonObject,
  RichTextDocument,
  TemplateDefinitionDto,
} from '@orven/sdk';

/**
 * Presentation helpers for the schema-driven editor. They mirror the server's
 * rules only to guide editors (e.g. which blocks a template offers); the
 * server validates every save and publish.
 */

export type FieldValue = unknown;

export function fieldLabel(field: FieldDefinitionDto): string {
  if (typeof field.label === 'string' && field.label !== '') return field.label;
  const spaced = field.name.replace(/([A-Z])/g, ' $1').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Templates offered for a content type (its own list plus templates that opt in). */
export function templatesFor(
  schema: ContentSchemaDto,
  contentType: ContentTypeDto,
): TemplateDefinitionDto[] {
  const names = new Set(contentType.templates);
  for (const template of schema.templates) {
    if (template.contentTypes.includes(contentType.name)) names.add(template.name);
  }
  return schema.templates.filter((template) => names.has(template.name));
}

export interface SelectOption {
  value: string;
  label: string;
}

export function selectOptions(field: FieldDefinitionDto): SelectOption[] {
  const options = Array.isArray(field.options) ? (field.options as unknown[]) : [];
  return options.flatMap((option) => {
    if (typeof option === 'string') return [{ value: option, label: option }];
    if (option !== null && typeof option === 'object' && 'value' in option) {
      const { value, label } = option as { value: string; label?: string };
      return [{ value, label: label ?? value }];
    }
    return [];
  });
}

interface Condition {
  field: string;
  equals?: unknown;
  notEquals?: unknown;
  in?: unknown[];
  isSet?: boolean;
}

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '') ||
    (Array.isArray(value) && value.length === 0)
  );
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Whether a field's `condition` holds for its sibling values (field visibility). */
export function conditionHolds(condition: unknown, siblings: Record<string, unknown>): boolean {
  if (condition === undefined || condition === null || typeof condition !== 'object') return true;
  const rule = condition as Condition;
  const value = siblings[rule.field];
  if (rule.equals !== undefined) return same(value, rule.equals);
  if (rule.notEquals !== undefined) return !same(value, rule.notEquals);
  if (rule.in !== undefined) return rule.in.some((option) => same(value, option));
  if (rule.isSet !== undefined) return isEmpty(value) !== rule.isSet;
  return true;
}

/** Initial data from field defaults (used for newly added blocks and components). */
export function defaultsFor(fields: readonly FieldDefinitionDto[]): JsonObject {
  const data: JsonObject = {};
  for (const field of fields) {
    if (field.defaultValue !== undefined) data[field.name] = structuredClone(field.defaultValue);
  }
  return data;
}

/**
 * Editor hint for a field: its description plus what the server enforces for
 * its flags (non-localized values are shared by all translations, read-only
 * values cannot be changed by editors).
 */
export function fieldHint(field: FieldDefinitionDto): string | undefined {
  const parts: string[] = [];
  if (typeof field.description === 'string' && field.description !== '') {
    parts.push(field.description);
  }
  if (field.localized === false) parts.push('Shared by all languages of this entry.');
  if (field.readOnly === true) parts.push('Read-only.');
  return parts.length > 0 ? parts.join(' ') : undefined;
}

/** Fields the editor renders: hidden fields keep their stored value but are not shown. */
export function editableFields(fields: readonly FieldDefinitionDto[]): FieldDefinitionDto[] {
  return fields.filter((field) => field.hidden !== true);
}

export function newBlockId(): string {
  return globalThis.crypto.randomUUID();
}

export function createBlockInstance(block: BlockDefinitionDto): BlockInstanceDto {
  return {
    id: newBlockId(),
    type: block.type,
    version: block.version,
    data: defaultsFor(block.fields),
  };
}

/**
 * Resets read-only fields to their defaults, the way the server treats new
 * data (also inside groups and single components). Other values are kept.
 */
export function withReadOnlyDefaults(
  fields: readonly FieldDefinitionDto[],
  data: JsonObject,
  schema?: Pick<ContentSchemaDto, 'components'>,
): JsonObject {
  const readOnlyWithoutDefault = new Set(
    fields
      .filter((field) => field.readOnly === true && field.defaultValue === undefined)
      .map((field) => field.name),
  );
  const next: JsonObject = Object.fromEntries(
    Object.entries(data).filter(([name]) => !readOnlyWithoutDefault.has(name)),
  );
  for (const field of fields) {
    const value = next[field.name];
    if (field.readOnly === true) {
      if (field.defaultValue !== undefined) next[field.name] = structuredClone(field.defaultValue);
      continue;
    }
    const nested =
      field.type === 'group'
        ? (field.fields as FieldDefinitionDto[] | undefined)
        : field.type === 'component' && field.repeatable !== true
          ? schema?.components.find((component) => component.name === field.component)?.fields
          : undefined;
    if (nested && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      next[field.name] = withReadOnlyDefaults(nested, value, schema);
    }
  }
  return next;
}

/**
 * Copy of a block with a new id. The server treats it as a new block, so
 * read-only fields get their defaults when the block definition is known.
 */
export function duplicateBlockInstance(
  instance: BlockInstanceDto,
  block?: BlockDefinitionDto,
  schema?: Pick<ContentSchemaDto, 'components'>,
): BlockInstanceDto {
  const copy = { ...structuredClone(instance), id: newBlockId() };
  return block ? { ...copy, data: withReadOnlyDefaults(block.fields, copy.data, schema) } : copy;
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

/** Inserts `item` before position `index` (clamped to the list; past the end appends). */
export function insertItem<T>(items: readonly T[], index: number, item: T): T[] {
  const position = Math.max(0, Math.min(Math.trunc(index), items.length));
  return [...items.slice(0, position), item, ...items.slice(position)];
}

/** The template governing a dynamic zone field, if any. */
export function templateForZone(
  template: TemplateDefinitionDto | undefined,
  zone: FieldDefinitionDto,
): TemplateDefinitionDto | undefined {
  return template?.zone === zone.name ? template : undefined;
}

/** Blocks a zone accepts (zone `blocks` option ∩ template `allowedBlocks`). */
export function allowedBlocks(
  schema: ContentSchemaDto,
  zone: FieldDefinitionDto,
  template: TemplateDefinitionDto | undefined,
): BlockDefinitionDto[] {
  const zoneAllowed = Array.isArray(zone.blocks) ? (zone.blocks as string[]) : undefined;
  return schema.blocks.filter(
    (block) =>
      (!zoneAllowed || zoneAllowed.includes(block.type)) &&
      (!template?.allowedBlocks || template.allowedBlocks.includes(block.type)),
  );
}

export function maxBlocksFor(
  schema: ContentSchemaDto,
  zone: FieldDefinitionDto,
  template: TemplateDefinitionDto | undefined,
): number {
  const zoneMax =
    typeof zone.maxBlocks === 'number' ? zone.maxBlocks : schema.limits.defaultMaxBlocks;
  return Math.min(zoneMax, template?.maxBlocks ?? schema.limits.maxBlocks);
}

export interface BlockAvailability {
  available: boolean;
  reason?: string;
}

/** Whether a block can be added now, with a reason shown in the picker when not. */
export function blockAvailability(
  block: BlockDefinitionDto,
  current: readonly BlockInstanceDto[],
  options: {
    template: TemplateDefinitionDto | undefined;
    maxBlocks: number;
    can: (permission: string) => boolean;
  },
): BlockAvailability {
  if (current.length >= options.maxBlocks) {
    return {
      available: false,
      reason: `This area holds at most ${String(options.maxBlocks)} blocks`,
    };
  }
  if (
    options.template?.uniqueBlocks.includes(block.type) &&
    current.some((instance) => instance.type === block.type)
  ) {
    return { available: false, reason: 'Already on the page (allowed once)' };
  }
  if (block.permission !== undefined && !options.can(block.permission)) {
    return { available: false, reason: `Requires the ${block.permission} permission` };
  }
  return { available: true };
}

/** Groups blocks by category, keeping registry order inside each group. */
export function groupByCategory<T extends { category: string }>(
  items: readonly T[],
): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.category) ?? [];
    group.push(item);
    groups.set(item.category, group);
  }
  return [...groups.entries()];
}

export function blockSearchMatches(block: BlockDefinitionDto, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return [block.label, block.description, block.type, block.category].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

/** A short summary of a block's content for the collapsed block list. */
export function blockSummary(instance: BlockInstanceDto): string {
  for (const key of ['heading', 'title', 'label']) {
    const value = instance.data[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  const body = instance.data.body;
  if (isRichText(body)) {
    const text = richTextPlain(body).trim();
    if (text !== '') return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  }
  return '';
}

/**
 * Human-readable location of a validation issue, e.g.
 * "Content › Block 2 (Featured dishes) › Dishes".
 */
export function describeIssuePath(
  path: readonly (string | number)[],
  schema: ContentSchemaDto,
  fields: readonly FieldDefinitionDto[],
  data: JsonObject,
): string {
  const parts: string[] = [];
  let currentFields: readonly FieldDefinitionDto[] | undefined = fields;
  let value: unknown = data;
  for (let index = 0; index < path.length; index += 1) {
    const segment = path[index];
    if (typeof segment === 'number') {
      const item: unknown = Array.isArray(value) ? value[segment] : undefined;
      const instance = item as Partial<BlockInstanceDto> | undefined;
      const block =
        typeof instance?.type === 'string'
          ? schema.blocks.find((candidate) => candidate.type === instance.type)
          : undefined;
      if (block) {
        parts.push(`Block ${String(segment + 1)} (${block.label})`);
        currentFields = block.fields;
        value = instance?.data;
        if (path[index + 1] === 'data') index += 1;
      } else {
        parts.push(`Item ${String(segment + 1)}`);
        value = item;
      }
      continue;
    }
    if (segment === undefined) break;
    const field: FieldDefinitionDto | undefined = currentFields?.find(
      (candidate) => candidate.name === segment,
    );
    parts.push(field ? fieldLabel(field) : segment);
    value =
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)[segment]
        : undefined;
    if (Array.isArray(field?.fields)) {
      currentFields = field.fields as FieldDefinitionDto[];
    } else if (field?.type === 'component' && typeof field.component === 'string') {
      currentFields = schema.components.find(
        (component) => component.name === field.component,
      )?.fields;
    } else if (field?.type !== 'dynamicZone') {
      currentFields = undefined;
    }
  }
  return parts.length > 0 ? parts.join(' › ') : 'Entry';
}

// ---------- Rich text ----------

type RichTextNode = RichTextDocument['content'][number];
interface Inline {
  text: string;
  marks?: ('bold' | 'italic' | 'underline' | 'code')[];
  link?: string;
}

export type RichTextKind =
  'paragraph' | 'heading-2' | 'heading-3' | 'heading-4' | 'quote' | 'bullets' | 'numbers';

export const RICH_TEXT_KINDS: { value: RichTextKind; label: string }[] = [
  { value: 'paragraph', label: 'Paragraph' },
  { value: 'heading-2', label: 'Heading 2' },
  { value: 'heading-3', label: 'Heading 3' },
  { value: 'heading-4', label: 'Heading 4' },
  { value: 'quote', label: 'Quote' },
  { value: 'bullets', label: 'Bulleted list' },
  { value: 'numbers', label: 'Numbered list' },
];

export function isRichText(value: unknown): value is RichTextDocument {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as { type?: unknown }).type === 'doc' &&
    Array.isArray((value as { content?: unknown }).content)
  );
}

export function emptyRichText(): RichTextDocument {
  return { type: 'doc', content: [{ type: 'paragraph', children: [] }] };
}

const inlineText = (children: readonly Inline[]) => children.map((child) => child.text).join('');

export function richTextPlain(document: RichTextDocument): string {
  return document.content.map(nodeText).join('\n\n');
}

export function nodeKind(node: RichTextNode): RichTextKind {
  switch (node.type) {
    case 'heading':
      return `heading-${String(node.level)}` as RichTextKind;
    case 'list':
      return node.ordered ? 'numbers' : 'bullets';
    default:
      return node.type;
  }
}

/** Editable text of a node; list items are one per line. */
export function nodeText(node: RichTextNode): string {
  return node.type === 'list' ? node.items.map(inlineText).join('\n') : inlineText(node.children);
}

const plainInline = (text: string): Inline[] => (text === '' ? [] : [{ text }]);

/**
 * Replaces the text of a node. Formatting (marks, links) is kept when the
 * text did not change; edited text becomes plain text.
 */
export function withNodeText(node: RichTextNode, text: string): RichTextNode {
  if (nodeText(node) === text) return node;
  if (node.type === 'list') {
    return { ...node, items: text.split('\n').map(plainInline) };
  }
  return { ...node, children: plainInline(text) };
}

export function withNodeKind(node: RichTextNode, kind: RichTextKind): RichTextNode {
  if (nodeKind(node) === kind) return node;
  const children: Inline[] =
    node.type === 'list' ? plainInline(node.items.map(inlineText).join(' ')) : node.children;
  switch (kind) {
    case 'paragraph':
      return { type: 'paragraph', children };
    case 'quote':
      return { type: 'quote', children };
    case 'heading-2':
    case 'heading-3':
    case 'heading-4':
      return { type: 'heading', level: Number(kind.slice(-1)), children };
    case 'bullets':
    case 'numbers':
      return {
        type: 'list',
        ordered: kind === 'numbers',
        items: node.type === 'list' ? node.items : [children],
      };
  }
}

/** Where a media asset belongs: the organization (both null), a brand or a location. */
export interface MediaScope {
  brandId: string | null;
  locationId: string | null;
}

export interface MediaScopeChoice {
  value: string;
  label: string;
  scope: MediaScope;
}

/**
 * Upload targets for the media library: the organization, each brand and each
 * location (under its brand). The server checks `media:write` at the chosen
 * scope, so choices the user may not upload to fail with 403.
 */
export function mediaScopeChoices(
  brands: readonly { id: string; name: string }[],
  locations: readonly { id: string; name: string; brandId: string }[],
): MediaScopeChoice[] {
  const choices: MediaScopeChoice[] = [
    {
      value: 'organization',
      label: 'Whole organization',
      scope: { brandId: null, locationId: null },
    },
  ];
  for (const brand of brands) {
    choices.push({
      value: `brand:${brand.id}`,
      label: brand.name,
      scope: { brandId: brand.id, locationId: null },
    });
    for (const location of locations.filter((candidate) => candidate.brandId === brand.id)) {
      choices.push({
        value: `location:${location.id}`,
        label: `${brand.name} › ${location.name}`,
        scope: { brandId: brand.id, locationId: location.id },
      });
    }
  }
  return choices;
}

/** Short description of an asset's scope for the library. */
export function mediaScopeLabel(scope: MediaScope): string {
  if (scope.locationId !== null) return 'Location';
  if (scope.brandId !== null) return 'Brand';
  return 'Organization';
}
