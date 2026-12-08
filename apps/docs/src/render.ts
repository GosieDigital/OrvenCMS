import type { OpenApiDocument } from '@orven/api';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface OperationLike {
  summary?: string;
  description?: string;
  tags?: string[];
}

/** Renders a dependency-free, static HTML index of the API operations. */
export function renderApiReference(document: OpenApiDocument): string {
  const rows: string[] = [];
  for (const [path, item] of Object.entries(document.paths ?? {})) {
    for (const method of METHODS) {
      const operation = (item as Record<string, OperationLike | undefined>)[method];
      if (!operation) continue;
      rows.push(
        `<tr><td><code class="m ${method}">${method.toUpperCase()}</code></td><td><code>${escapeHtml(path)}</code></td>` +
          `<td>${escapeHtml(operation.tags?.join(', ') ?? '')}</td><td>${escapeHtml(operation.summary ?? '')}</td></tr>`,
      );
    }
  }
  const schemas = Object.keys(document.components?.schemas ?? {}).sort();
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(document.info.title)} ${escapeHtml(document.info.version)} – API reference</title>
<style>
body{font-family:system-ui,sans-serif;max-width:1100px;margin:40px auto;padding:0 20px;color:#1c1917}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:8px 10px;border-bottom:1px solid #e7e5e4}
code{font-size:13px}.m{font-weight:700}.get{color:#15803d}.post{color:#c2410c}.patch{color:#a16207}.delete{color:#b91c1c}
</style></head><body>
<h1>${escapeHtml(document.info.title)} <small>${escapeHtml(document.info.version)}</small></h1>
<p>${escapeHtml(document.info.description ?? '')}</p>
<p>Machine-readable specification: <a href="openapi.json">openapi.json</a> (OpenAPI ${escapeHtml(document.openapi)}).
Authenticate with <code>Authorization: Bearer &lt;token&gt;</code>.</p>
<h2>Operations</h2>
<table><thead><tr><th>Method</th><th>Path</th><th>Tag</th><th>Summary</th></tr></thead><tbody>
${rows.join('\n')}
</tbody></table>
<h2>Schemas</h2>
<p>${schemas.map((name) => `<code>${escapeHtml(name)}</code>`).join(', ')}</p>
</body></html>
`;
}
