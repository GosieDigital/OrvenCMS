# Field system

_Fully implemented_ in `packages/content/src/engine/fields.ts` (field types) and
`packages/content/src/engine/definitions.ts` (`fieldBaseSchema`).

A field definition is the base options plus type-specific options. At `seal()` the registry
merges both into a **strict** Zod object, so a typo such as `maxLenght` is a `ConfigurationError`
at startup, not silent data loss.

```ts
{ name: 'heading', type: 'text', label: 'Heading', required: true, maxLength: 120 }
```

## Base options (every field)

| Option         | Type                                            | Effect                                                                              |
| -------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| `name`         | camelCase string                                | Key in the data object (`/^[a-z][a-zA-Z0-9]{0,63}$/`). Unique among siblings.       |
| `type`         | string                                          | A registered field type.                                                            |
| `label`        | string (≤120)                                   | Editor label.                                                                       |
| `description`  | string (≤500)                                   | Editor help text.                                                                   |
| `required`     | boolean                                         | Checked **only in `publish` mode**. Drafts may be incomplete.                       |
| `defaultValue` | plain JSON                                      | Applied by `createDefaults` to top-level content type fields (see note below).      |
| `localized`    | boolean                                         | `false`: value shared by all translations (see [LOCALIZATION.md](LOCALIZATION.md)). |
| `hidden`       | boolean                                         | Not shown in the editor; kept when a save omits it. Still validated and delivered.  |
| `readOnly`     | boolean                                         | Clients cannot set or change it: `defaultValue` on create, stored value afterwards. |
| `condition`    | `{ field, equals \| notEquals \| in \| isSet }` | Makes `required` apply only when the sibling matches.                               |
| `access`       | `{ update: 'scope:action' }`                    | Changing the value requires that permission (see below).                            |

Notes on what the server enforces today:

- `readOnly`, `hidden` and `localized` follow the normative definitions in
  [Field flags](#field-flags) below. Use `access` when changing a value needs a specific
  permission.
- `condition` needs exactly one operator and must name a sibling field (checked at seal). It only
  gates `required`; a value for an inactive field is still accepted and validated.
- `access.update` must be a known permission (`isPermission`). The service checks it for
  **top-level fields of content types and top-level fields of blocks**; `access` on fields nested
  in groups, arrays or components is not checked yet.
- `defaultValue` is copied by `createDefaults` only for the content type's own top-level fields.
  Defaults of block and component fields are not inserted into template default blocks; the editor
  is expected to apply them when it adds a block.

## Field flags

Normative definitions. "Client" means any write through the content service: the REST API, the
SDK and the admin all use the same use cases (`create`, `update`). Enforcement lives in
`applyFieldFlags` and `syncSharedFields` (`packages/content/src/service/service.ts`).

**`readOnly`**: the value is owned by the schema, not by clients.

- Create: the stored value is `defaultValue`, or absent when there is none. A client value that
  differs is rejected with the validation issue `Read-only field` (HTTP 422); sending the default
  is accepted.
- Update: the stored value is kept. Omitting the field keeps it; sending the stored value is
  accepted; a different value is rejected.
- Still validated (it must satisfy its type), stored, published and delivered.
- Admin: the input is shown disabled. A duplicated block gets the defaults again, because the
  server treats it as a new block.

**`hidden`**: not part of the editing surface.

- The admin does not render the field and keeps its value unchanged.
- Update: when a client omits the field, the stored value is kept rather than erased. A client
  may still set it explicitly (for example an integration); `hidden` is not an authorization
  control. Use `readOnly` or `access` for that.
- Still validated, stored, published and delivered. `hidden` never removes a value from delivery.

**`localized`** (default `true`): `false` means one value per document, shared by all locales.

- Creating a translation copies the value from the document (a client value is replaced).
- Updating any locale copies a changed value into the drafts of the other locales of the
  document (new revision each, `updatedBy` = the editor). Archived variants are skipped.
- Publishing stays per locale: other locales deliver the new shared value after they are
  published themselves.
- Admin: the field is marked "Shared by all languages of this entry".

**Where the rules apply**

| Location of the field                                | readOnly / hidden                                   | localized: false      |
| ---------------------------------------------------- | --------------------------------------------------- | --------------------- |
| Top-level field of a content type                    | Enforced                                            | Enforced              |
| Field of a group or a non-repeatable component       | Enforced, matched by path                           | Not supported         |
| Top-level field of a block in a dynamic zone         | Enforced, matched by block id; a new block = create | Not supported         |
| Field inside an array or a repeatable component      | Editor hint only (admin disables / hides)           | Not supported         |
| Whole dynamic zone field declared `localized: false` | n/a                                                 | Enforced (whole zone) |

A container (group, component, block) that did not exist before counts as a create for its
fields. Removing a container removes its read-only children; re-adding it yields the defaults.

**Explicit product decisions (open)**

These are deliberately not decided in code. The current behavior is stated so that it can be
changed on purpose:

1. **Arrays and repeatable components**: items have no stable identity (reordering, inserting),
   so "the stored value of this item" is undefined. Options: give items ids (like blocks), or
   keep flags there as editor hints. Current: editor hints.
2. **Version restore** copies the restored version's values, including read-only values, without
   the read-only check: the values come from the server's own history. Current: allowed.
3. **Privileged writes to read-only fields** (seeds, plugins, migrations): there is no service API
   for them; they need direct repository access. Current: none.
4. **Content-type-level `localized: false`**: the service does not prevent translations of such a
   type. Current: metadata only.
5. **Shared-field sync is not atomic**: the edited entry is saved first; a failing variant (for
   example a concurrent edit) leaves the variants out of sync until the next save. Options: one
   transaction across variants, or a document-level revision. Current: best effort.
6. **`readOnly` + `required` without `defaultValue`** can never be published. The registry does
   not reject this combination. Current: schema author's responsibility.
7. **Nested `localized: false`** (inside groups, components, blocks): not supported; translations
   of blocks have different block ids, so there is nothing to match. Current: ignored.

## Builtin field types

| Type           | Kind        | Options (defaults)                                                         | Stored value                                        |
| -------------- | ----------- | -------------------------------------------------------------------------- | --------------------------------------------------- |
| `text`         | leaf        | `minLength`, `maxLength` (255, ≤10 000), `pattern` (regex, `u`)            | string                                              |
| `textarea`     | leaf        | `maxLength` (5000, ≤100 000)                                               | string                                              |
| `richText`     | leaf        | `maxLength` of plain text (50 000, ≤500 000)                               | rich text document (see below)                      |
| `number`       | leaf        | `min`, `max`, `integer` (false)                                            | number                                              |
| `decimal`      | leaf        | `scale` (2, ≤6)                                                            | string, e.g. `"12.50"`                              |
| `boolean`      | leaf        | –                                                                          | boolean                                             |
| `date`         | leaf        | –                                                                          | `YYYY-MM-DD`                                        |
| `dateTime`     | leaf        | –                                                                          | ISO 8601 with offset                                |
| `select`       | leaf        | `options` (strings or `{ value, label }`, 1–200)                           | one option value                                    |
| `multiSelect`  | leaf        | `options`, `maxItems`                                                      | array of distinct option values                     |
| `email`        | leaf        | –                                                                          | string (≤320)                                       |
| `url`          | leaf        | –                                                                          | `http(s)://`, `mailto:`, `tel:`, `/path`, `#anchor` |
| `slug`         | leaf        | –                                                                          | lowercase kebab-case (≤120)                         |
| `json`         | leaf        | `maxBytes` (8 KiB, ≤32 KiB)                                                | plain JSON, depth ≤10, never executed               |
| `media`        | leaf        | `multiple` (false), `maxItems` (≤200)                                      | `{ id, alt? }` or an array of them                  |
| `relationship` | leaf        | `target` (required), `contentTypes`, `multiple` (false), `maxItems` (≤100) | `{ id }` or an array of distinct `{ id }`           |
| `group`        | group       | `fields` (1–100)                                                           | nested object                                       |
| `array`        | array       | `fields`, `minItems`, `maxItems` (≤200)                                    | array of objects                                    |
| `component`    | component   | `component` (name), `repeatable` (false), `minItems`, `maxItems`           | object or array of objects                          |
| `dynamicZone`  | dynamicZone | `blocks` (allowed types), `minBlocks`, `maxBlocks` (≤200)                  | array of block instances                            |

`component` is described in [COMPONENT_SYSTEM.md](COMPONENT_SYSTEM.md), `dynamicZone` in
[DYNAMIC_ZONES.md](DYNAMIC_ZONES.md).

### Rich text

`richText` values are a small structured document (`richTextSchema` in `engine/rich-text.ts`),
never HTML:

```json
{
  "type": "doc",
  "content": [
    { "type": "heading", "level": 2, "children": [{ "text": "Welcome" }] },
    { "type": "paragraph", "children": [{ "text": "Fresh pasta ", "marks": ["bold"] }] }
  ]
}
```

Nodes: `paragraph`, `heading` (levels 2–4), `quote`, `list` (`ordered`, `items`). Inline text has
optional `marks` (`bold`, `italic`, `underline`, `code`) and an optional `link` restricted by
`SAFE_URL_PATTERN`. All objects are strict, so unknown keys such as `html` are rejected. Helpers:
`richTextToPlainText`, `isRichTextEmpty` (used for `required`).

### References

`media` and `relationship` values hold ids only. During validation the registry collects
`ContentReference`s (`target`, `id`, `contentTypes`, `path`); the service verifies them through
`ReferenceResolver`s. Reference targets are registered with `registerReferenceTarget`; the
registry provides `media` and `entry`, the gastronomy module adds `dish`, `location` and `brand`.

```ts
{ name: 'related', type: 'relationship', target: 'entry', contentTypes: ['blogPost'], multiple: true, maxItems: 6 }
```

### Required and emptiness

`required` fails when the value is missing, `null`, or empty according to the type's `isEmpty`
(default: blank string or empty array; `richText` uses `isRichTextEmpty`; `boolean` only treats
`null`/missing as empty, so `false` satisfies `required`).

## Custom field types

Modules can add **leaf** field types with `registerFieldType`. Container behavior (`group`,
`array`, `component`, `dynamicZone`) is tied to the builtin options, so custom types should use
`kind: 'leaf'`.

```ts
import type { ContentModule } from '@orven/content';
import { z } from 'zod';

export const brandingContentModule: ContentModule = {
  name: 'acme-branding',
  register(registry) {
    registry.registerFieldType({
      type: 'color',
      label: 'Color',
      description: 'Hex color such as #1a2b3c',
      kind: 'leaf',
      options: { allowAlpha: z.boolean().default(false) },
      value: (field) =>
        z.string().regex(field.allowAlpha === true ? /^#[0-9a-f]{8}$/i : /^#[0-9a-f]{6}$/i),
      source: 'acme-branding',
    });
  },
};
```

`FieldTypeDefinition` members: `type`, `label`, `description`, `kind`, `options` (a Zod raw shape
merged with the base options), `value(field)` (value schema; `required` is checked separately),
optional `isEmpty`, optional `references(field, value)` to report ids for resolution, and `source`.
The type name must match `/^[a-z][a-zA-Z0-9]{0,63}$/` to be usable in field definitions. Field types
appear in `describe().fieldTypes`.
