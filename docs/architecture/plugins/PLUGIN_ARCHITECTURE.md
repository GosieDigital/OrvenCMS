# Plugin architecture

Status: **Foundation created**. Manifest, lifecycle, dependencies, compatibility, configuration,
capability gating, event-bus access and content-schema contributions are implemented in
`@orven/plugins`. API routes and admin extensions are **architecture defined only**: they are
reserved capabilities, and the host rejects plugins that request them.

> **Plugins are not sandboxed.** A plugin is an ES module that runs in the same Node.js process with
> the same privileges as OrvenCMS. This is **not a secure sandbox**, and nothing in this document
> should be read as describing one. Install only plugins you trust as much as OrvenCMS itself.
> See [PLUGIN_SECURITY.md](PLUGIN_SECURITY.md) and [ADR 0008](../decisions/0008-plugin-system.md).

## Building blocks

| Concept        | Where                                    | Status                                |
| -------------- | ---------------------------------------- | ------------------------------------- |
| Manifest       | `packages/plugins/src/manifest.ts`       | Fully implemented                     |
| `definePlugin` | `packages/plugins/src/plugin.ts`         | Fully implemented                     |
| Host / runtime | `createPluginModules` → `OrvenModule`s   | Fully implemented                     |
| Configuration  | `config` schema + operator config per id | Fully implemented                     |
| Events         | `events:subscribe`, `events:emit`        | Fully implemented                     |
| Content schema | `content` module, `content:schema`       | Fully implemented                     |
| Custom fields  | `registerFieldType` via content module   | Prepared (see below)                  |
| API routes     | `api:routes`                             | Architecture defined only             |
| Admin UI       | `admin:extensions`                       | Architecture defined only             |
| Permissions    | `permissions` in the manifest            | Declared and logged, **not enforced** |
| Isolation      | —                                        | Not implemented (roadmap)             |

## Life of a plugin

```text
import → definePlugin()          manifest validated (Zod), content capability checked
compose → collectPluginContentModules()
          registry.use(module) … registry.seal()      schema known before any request
compose → createPluginModules()  compatibility, available capabilities, dependencies
                                  (missing, version mismatch, cycles), configuration
start   → runtime.start()        plugins start in dependency order: setup(context) → start()
stop    → runtime.stop()         reverse order: stop()
```

The server's composition root (`apps/server/src/application.ts`) takes plugins through
`createOrvenApplication(config, { plugins, pluginConfig })`. Loading plugins dynamically from a
directory or a configuration file is **not implemented**. Plugins are added in code, by building a
custom server entry point. This is deliberate: it keeps the trust decision explicit.

## Extension points

1. **Domain events.** These are typed events on the in-process event bus
   (`brand.created`, `location.created`, `dish.created`, `dish.updated`, `dish.deleted`).
   Handlers are awaited one after another within the process, after the change is persisted.
   Events themselves are not persisted. A failing handler is logged and does not abort the
   emitter.
2. **Content schema.** Plugins contribute fields, components, blocks, templates and content types
   through a `ContentModule`. They go through the same validation as core definitions: name
   collisions, cross-references, component cycles and depth limits. Plugins cannot modify
   definitions they do not own.
3. **Reference targets.** A content module may register reference targets, but resolving them
   needs a `ReferenceResolver` wired by the composition root. Plugin-provided resolvers are
   _prepared_, not exposed yet.
4. **API routes (planned).** These will be mounted under `/v1/plugins/{pluginId}/…` and will
   receive the same `TenantContext` as core routes. A plugin never gets an unauthenticated tenant
   handle.
5. **Admin extensions (planned).** These will be declarative first: block previews, settings forms
   generated from the configuration schema, and navigation entries. Arbitrary plugin JavaScript in
   the admin is deferred until a Content Security Policy and isolation story exist.

See [PLUGIN_MANIFEST.md](PLUGIN_MANIFEST.md), [PLUGIN_PERMISSIONS.md](PLUGIN_PERMISSIONS.md),
[PLUGIN_SANDBOX_ROADMAP.md](PLUGIN_SANDBOX_ROADMAP.md) and the
[developer guide](PLUGIN_DEVELOPER_GUIDE.md).
