# @orven/plugins

Plugin system foundation. Owner: **plugin-engineer**.

- `definePlugin({ manifest, setup })` – manifest validated with Zod (name, semver version, `orven` compatibility range, capabilities, declared permissions, plugin dependencies).
- `createPluginModules(plugins, { orvenVersion, logger, events })` – checks compatibility, dependency presence/versions and cycles, and returns core runtime modules (start in dependency order, stop in reverse).
- Capabilities (`events:subscribe`, `events:emit`) are enforced on the host API handed to the plugin.

**Security notice:** plugins run in-process with full Node.js privileges. Declared `permissions` are
informational only. Do not install untrusted plugins. Real isolation (worker/isolate sandbox) is planned – see ADR 0008.
