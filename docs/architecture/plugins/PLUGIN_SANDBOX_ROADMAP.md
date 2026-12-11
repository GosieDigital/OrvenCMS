# Plugin isolation roadmap

Status: **Not implemented**. This is a plan, not a feature. Until it ships, plugins are trusted
in-process code ([ADR 0008](../decisions/0008-plugin-system.md)).

Isolation becomes necessary as soon as OrvenCMS runs plugins written by people the operator does
not fully trust, for example a public plugin directory or customer-provided plugins in the cloud
offering. A marketplace is out of scope today.

## Stages

| Stage | Goal                                                           | Mechanism (candidate)                                                                                                                | Status   |
| ----- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 0     | Honest trust model, declared capabilities/permissions, logging | current host                                                                                                                         | Done     |
| 1     | Enforce declared permissions at the API surface we hand out    | permission-checked host services (content, secrets, HTTP client) instead of raw imports; lint rules for first-party plugins          | Planned  |
| 2     | Process isolation for untrusted plugins                        | separate worker process per plugin, RPC over a narrow, schema-validated protocol, no DB credentials in the worker, egress allow-list | Planned  |
| 3     | Fine-grained isolation for small extensions                    | WebAssembly components (e.g. WASI) or V8 isolates for block renderers and transforms with fuel/memory limits                         | Research |
| 4     | Supply chain                                                   | signed plugin packages, provenance, reproducible builds, review process                                                              | Research |

## Design constraints for stage 2

- A plugin worker never receives `DATABASE_URL`, preview or session secrets.
- Every call into the host goes through RPC carrying a host-issued tenant handle. The host re-checks
  permissions; the worker cannot construct a tenant context.
- Resource limits apply: CPU time, memory, timeouts, and concurrency per plugin.
- Crashes and timeouts degrade the plugin's features, never the CMS.
- Node's experimental permission model (`--permission`) is evaluated as an extra layer on top of
  this, not as a replacement: it applies process-wide, so a separate process is still needed.

## Non-goals

- Pretending that the in-process host isolates anything.
- Running arbitrary plugin JavaScript in the admin UI before CSP and isolation are in place.
