# Plugin security

## The honest summary

- Plugins are **trusted code**. They run in-process with the full privileges of the OrvenCMS
  server: they can read the file system and environment variables (including `DATABASE_URL` and
  secrets), access the database, open network connections and change global state.
- **This is not a sandbox.** Capabilities and permissions describe intent and protect against
  mistakes. They do not protect against malice.
- Treat installing a plugin like adding a dependency to the server: review it, pin it and update it
  deliberately.

## What the host does enforce

| Control                                    | Protects against                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| Manifest validation at import              | Malformed metadata, impossible versions                                   |
| Core version range                         | Running against an incompatible core                                      |
| Dependency and cycle checks                | Broken start order, missing prerequisites                                 |
| Reserved capabilities rejected             | Plugins assuming APIs that do not exist yet                               |
| Capability-gated context                   | Accidental use of undeclared host APIs                                    |
| Configuration validated before `setup`     | Misconfiguration surfacing at runtime                                     |
| Content definitions validated and sealed   | Invalid schemas, collisions with core definitions, runtime schema changes |
| Content data validated, no code in content | Stored content never contains executable code; blocks are data            |
| Event handler errors isolated              | One failing subscriber aborting a domain operation                        |

## Operator checklist

1. Install plugins only from sources you trust; pin exact versions; review changes on updates.
2. Read the declared `permissions` (they are logged at startup) and compare them with what the
   plugin is supposed to do.
3. Run OrvenCMS with least privilege: a non-root container user (the official image does this),
   a database role without superuser rights, and network egress limited to what plugins need.
4. Keep secrets in the environment or a secret store, never in plugin configuration that is
   checked into version control.
5. Watch the logs for plugin warnings and errors.

## Plugin author checklist

- Declare every capability and permission you use.
- Validate external input (webhooks, API responses) with Zod.
- Never log secrets, tokens or personal data.
- Prefix block and content type names with your plugin's domain to avoid collisions, and version
  block data with migrations.
- Use core services with a `TenantContext` for tenant data. Do not query tables directly.

See [PLUGIN_SANDBOX_ROADMAP.md](PLUGIN_SANDBOX_ROADMAP.md) for the planned path to isolation.
