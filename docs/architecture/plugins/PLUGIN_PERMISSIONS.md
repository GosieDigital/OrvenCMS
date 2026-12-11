# Plugin capabilities and permissions

There are two separate concepts. Both are declared in the manifest.

## Capabilities: host APIs (checked)

A capability unlocks part of the `PluginContext` or a composition-time contribution. The host
checks the declared capabilities when the plugin _uses_ the API:

| Capability         | Unlocks                                              | Checked when                   |
| ------------------ | ---------------------------------------------------- | ------------------------------ |
| `events:subscribe` | `context.events.on`                                  | each call (`ForbiddenError`)   |
| `events:emit`      | `context.events.emit`                                | each call                      |
| `content:schema`   | `content` module registered into the schema registry | `definePlugin` and composition |
| `api:routes`       | reserved                                             | startup rejects the plugin     |
| `admin:extensions` | reserved                                             | startup rejects the plugin     |

**Capability checks are an accident guard, not a security boundary.** They catch plugins that use
an API they did not declare, so the operator always sees the full list. A malicious plugin can
bypass them, because it shares the process.

## Permissions: declared intent (not enforced)

| Permission         | Meaning                                                   |
| ------------------ | --------------------------------------------------------- |
| `network:outbound` | Calls external services (POS, delivery platforms).        |
| `secrets:read`     | Reads credentials from the environment or a secret store. |
| `content:read`     | Reads tenant content.                                     |
| `content:write`    | Changes tenant content.                                   |

Permissions are recorded and logged as a **warning** when the plugin starts ("declarative and not
enforced (no sandbox)"). They tell operators what a plugin intends to do. They do **not** restrict
what it can do.

## Tenancy and plugins

When plugins get tenant-facing APIs (planned `api:routes`), they will receive the same
`TenantContext` as core use cases. Core services call `assertTenantContext` and check permissions,
so a plugin that goes through core services cannot skip tenancy checks _by accident_. A plugin
that imports the database package directly can bypass them. This is one reason plugins must be
trusted.
