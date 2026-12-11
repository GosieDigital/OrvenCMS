# Plugin development

Plugins extend OrvenCMS with event handlers and content definitions (blocks, components, templates,
content types). Read this first: **plugins run in-process with full server privileges; they are not
sandboxed** ([Plugin security](../architecture/plugins/PLUGIN_SECURITY.md)).

## 1. Create the package

```bash
mkdir -p plugins/opening-banner/src && cd plugins/opening-banner
```

`package.json`:

```json
{
  "name": "opening-banner",
  "version": "0.1.0",
  "type": "module",
  "exports": "./dist/index.js",
  "peerDependencies": { "@orven/plugins": "^0.0.1" },
  "dependencies": { "zod": "^4.0.0" }
}
```

## 2. Define the plugin

```ts
// src/index.ts
import { definePlugin } from '@orven/plugins';
import { z } from 'zod';

export default definePlugin({
  manifest: {
    name: 'opening-banner',
    id: 'com.example.opening-banner',
    version: '0.1.0',
    displayName: 'Opening banner',
    author: 'Example GmbH',
    license: 'Apache-2.0',
    orven: '^0.1.0',
    capabilities: ['content:schema', 'events:subscribe'],
  },
  config: z.object({ defaultTone: z.enum(['info', 'celebration']).default('info') }),
  content: {
    name: 'opening-banner',
    register(registry) {
      registry.registerBlock({
        type: 'opening-banner',
        label: 'Opening banner',
        description: 'Announces a new location or changed opening hours',
        category: 'Gastronomy',
        icon: 'megaphone',
        fields: [
          { name: 'message', type: 'text', label: 'Message', required: true, maxLength: 140 },
          { name: 'location', type: 'relationship', target: 'location', label: 'Location' },
          {
            name: 'tone',
            type: 'select',
            label: 'Tone',
            options: ['info', 'celebration'],
            defaultValue: 'info',
          },
        ],
      });
    },
  },
  setup(context) {
    const off = context.events.on('location.created', ({ location }) => {
      context.logger.info('New location – consider adding an opening banner', {
        locationId: location.id,
      });
    });
    return { stop: off };
  },
});
```

Check the exact field options in [Field system](../architecture/content-engine/FIELD_SYSTEM.md) and
[Custom blocks](custom-blocks.md).

## 3. Register it in your server

```ts
import { createOrvenApplication, loadConfig } from '@orven/server';
import openingBanner from 'opening-banner';

const app = createOrvenApplication(loadConfig(process.env), {
  plugins: [openingBanner],
  pluginConfig: { 'com.example.opening-banner': { defaultTone: 'celebration' } },
});
await app.runtime.start();
```

At startup OrvenCMS validates compatibility, dependencies, capabilities and configuration, then
seals the schema registry with your block. The block appears in the page builder's block picker
and in `GET /v1/content/schema`. Delivery returns its data under the block's `type`, and your
front end renders it.

## 4. Test it

See [the developer guide](../architecture/plugins/PLUGIN_DEVELOPER_GUIDE.md#testing). At minimum:

- the manifest is valid (`definePlugin` does not throw);
- the block validates correct data and rejects wrong data (`registry.validateEntry`);
- event handlers do what they should (`createPluginModules` + `createRuntime`).

## 5. Evolve safely

- When you change a block's data shape, bump the block `version` and add a migration.
- Update the `orven` range when you test against new OrvenCMS versions.
- Not available yet: custom API routes (`api:routes`), admin UI extensions (`admin:extensions`) and
  admin widgets for custom field types. The host rejects plugins that request these capabilities.
