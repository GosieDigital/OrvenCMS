# Plugin developer guide

This guide is the architecture-level reference. For a step-by-step walkthrough, see
[docs/guides/plugin-development.md](../../guides/plugin-development.md).

## Anatomy

```text
my-plugin/
  package.json         name, version, "type": "module", peer dependency on @orven/plugins
  src/index.ts         export default definePlugin({ manifest, config?, content?, setup })
  src/index.test.ts    tests with createPluginModules + createRuntime
```

## Lifecycle hooks

- `setup(context)` runs once, when the plugin's runtime module starts and after its dependencies
  have started. Register event handlers here. You may return `{ start?, stop? }`.
- `start()` runs right after `setup`. Use it for timers and connections.
- `stop()` runs on shutdown in reverse dependency order. Close everything you opened. SIGTERM
  triggers this through the server's graceful shutdown.

## Contributing content

Custom blocks, components, templates and content types are **data definitions**: field lists with
validation rules. They contain no rendering code. The front end decides how a block looks; the
admin generates editing forms from the definitions.

```ts
content: {
  name: 'my-plugin',
  register(registry) {
    registry
      .registerComponent({ name: 'myPluginBadge', label: 'Badge', fields: [/* … */] })
      .registerBlock({ type: 'my-plugin-badges', label: 'Badges', fields: [/* … */] })
      .registerTemplate({ name: 'myPluginLanding', label: 'Landing', contentTypes: ['page'], /* … */ });
  },
}
```

Rules:

- The registry is **sealed** before the server accepts requests. Definitions cannot change at
  runtime, and clients cannot define schemas.
- Duplicate names fail at startup, so namespace your names.
- When you change the shape of a block's data, bump `version` and add a migration function from
  the previous version. Stored instances are migrated on read and on delivery.
- Custom **field types** (`registerFieldType`) are _prepared_ in the registry, but the admin can
  only render the built-in field types. A custom field type needs an admin extension, which is not
  available yet.

## Events

```ts
setup(context) {
  const off = context.events.on('dish.updated', ({ dish, previous }) => {
    // Handlers run in-process; keep them fast or hand work to a queue.
  });
  return { stop: off };
}
```

Declare `events:subscribe`. Without it, `on` throws `ForbiddenError`.

## Testing

```ts
const modules = createPluginModules([myPlugin], {
  orvenVersion: '0.1.0',
  logger,
  events,
  config: { 'com.example.my-plugin': { style: 'text' } },
});
const runtime = createRuntime({ logger, modules });
await runtime.start();
// … emit events, assert effects …
await runtime.stop();
```

For content contributions, build a registry from `coreContentModule` and your module, `seal()` it,
and assert that `validateEntry` accepts and rejects your block data as expected.

## Security reminders

Your plugin runs with full server privileges, and operators will rely on your manifest to judge
it. Declare honestly, validate input, never log secrets, and read
[PLUGIN_SECURITY.md](PLUGIN_SECURITY.md).
