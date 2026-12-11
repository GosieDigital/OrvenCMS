# 0008 – In-process plugin system without a sandbox

- Status: Accepted
- Date: 2026-12-08

## Context

OrvenCMS must be extensible: POS sync, delivery platform exports, nutrition calculators, custom
content types. A plugin system needs a manifest, registration, a lifecycle, capabilities and
permissions, dependencies between plugins, and version compatibility. Real isolation of untrusted
code (separate processes, V8 isolates, WebAssembly) is a large project with its own security model.

## Decision

- Plugins are ordinary ES modules created with `definePlugin({ manifest, setup })` from
  `@orven/plugins`.
- The **manifest** (validated with Zod) declares `name`, `version` (semver), `orven` (a compatible
  core version range), `dependencies` (other plugins by name → semver range), `capabilities`
  (`events:subscribe`, `events:emit`) and the `permissions` the plugin intends to use
  (`network:outbound`, `secrets:read`, `content:read`, `content:write`).
- On startup, `createPluginModules` validates every manifest. It checks core-version compatibility
  and that dependencies exist, orders plugins by dependency (detecting cycles), and turns each
  plugin into an `OrvenModule` with `start` and `stop` in the shared runtime.
- Plugins receive a **context** that exposes only what their capabilities grant. For example, the
  event bus `on` is only available with `events:subscribe`.

### What this is not

**Plugins run in the same Node.js process with the same privileges as OrvenCMS.** Capability gating
limits the API surface we hand to a plugin, but a plugin can still import `node:fs`, open network
connections, or read environment variables. **This is not a sandbox and gives no security
isolation.** Declared `permissions` are recorded and logged but **not enforced** yet. The runtime
logs a warning to that effect when it starts a plugin that declares permissions.

**Install only plugins you trust as much as OrvenCMS itself.**

## Consequences

- Plugin authoring is simple and fast to iterate on.
- Running untrusted third-party plugins (for example from a marketplace) will need real isolation:
  out-of-process workers or isolates talking to a narrow RPC API, with enforced permissions. That
  is recorded in `docs/roadmap.md` and will get its own ADR.
- Manifest, capabilities and permissions are designed so that the same plugin contract can later
  run in an isolated host.

## Update (Phase 2)

The manifest gained `id`, `author`, `license` and `homepage`. Plugins can declare a configuration
schema, which is validated before `setup`, and contribute content-schema modules (capability
`content:schema`). `api:routes` and `admin:extensions` are reserved capabilities that the host
rejects for now. The trust model above is unchanged. Details are in
[docs/architecture/plugins](../plugins/PLUGIN_ARCHITECTURE.md).
