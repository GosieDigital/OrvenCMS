# Plugin manifest

Validated with Zod by `definePlugin` when the plugin is imported, so a broken manifest fails fast.
Source of truth: `packages/plugins/src/manifest.ts`.

| Field          | Required | Description                                                                                                                                              |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | yes      | npm package name (`allergen-badges`, `@acme/pos-sync`).                                                                                                  |
| `id`           | no       | Stable identifier for configuration and stored data, e.g. `com.example.allergen-badges`. Defaults to `name`. Lowercase letters, digits, `.` and `-`.     |
| `version`      | yes      | Semantic version of the plugin.                                                                                                                          |
| `displayName`  | no       | Human-readable name (≤ 100 chars).                                                                                                                       |
| `description`  | no       | ≤ 500 chars.                                                                                                                                             |
| `author`       | no       | String or `{ name, email?, url? }`.                                                                                                                      |
| `license`      | no       | SPDX expression, e.g. `Apache-2.0`.                                                                                                                      |
| `homepage`     | no       | URL.                                                                                                                                                     |
| `orven`        | yes      | Compatible OrvenCMS versions as a semver range (`^0.1.0`). Checked against the running version at startup; prereleases are included.                     |
| `dependencies` | no       | Other plugins by name → semver range. A missing plugin, a version mismatch or a cycle aborts startup. Dependencies start first.                          |
| `capabilities` | no       | Host APIs the plugin uses: `events:subscribe`, `events:emit`, `content:schema`. `api:routes` and `admin:extensions` are reserved and currently rejected. |
| `permissions`  | no       | Declared intent: `network:outbound`, `secrets:read`, `content:read`, `content:write`. Logged at startup, **not enforced**.                               |

Beyond the manifest, the plugin object can carry:

| Property  | Description                                                                                                                                                                                                          |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config`  | Configuration schema (any object with Zod-compatible `safeParse`). The operator's configuration for the plugin id is validated before `setup`. If a plugin has no schema but receives configuration, startup aborts. |
| `content` | `ContentModule` with fields, components, blocks, templates and content types. Requires `content:schema`.                                                                                                             |
| `setup`   | `(context) => { start?, stop? } \| undefined` lifecycle hooks. `context` contains `manifest`, `config`, a child `logger`, and capability-gated `events`.                                                             |

## Example

```ts
import { definePlugin } from '@orven/plugins';
import { z } from 'zod';

export default definePlugin({
  manifest: {
    name: 'allergen-badges',
    id: 'com.example.allergen-badges',
    version: '1.2.0',
    displayName: 'Allergen badges',
    author: { name: 'Example GmbH', url: 'https://example.com' },
    license: 'Apache-2.0',
    orven: '^0.1.0',
    capabilities: ['content:schema', 'events:subscribe'],
    permissions: [],
  },
  config: z.object({ style: z.enum(['icons', 'text']).default('icons') }),
  content: {
    name: 'allergen-badges',
    register(registry) {
      registry.registerBlock({
        type: 'allergen-badges',
        label: 'Allergen badges',
        category: 'Gastronomy',
        fields: [{ name: 'heading', type: 'text', label: 'Heading', maxLength: 80 }],
      });
    },
  },
  setup(context) {
    context.logger.info('Allergen badges ready', { style: context.config.style });
    return undefined;
  },
});
```

## Versioning rules

- A breaking change to stored block data must bump the **block** `version` and ship a migration
  (see [Dynamic zones](../content-engine/DYNAMIC_ZONES.md)). Bumping the plugin version alone does
  not migrate content.
- Removing a block type leaves existing instances in stored entries. Delivery drops unknown blocks;
  the admin shows them as unknown so they can be removed.
