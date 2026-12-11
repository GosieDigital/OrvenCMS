import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Content Security Policy for the admin SPA. Same-origin only: the admin talks
 * to the API on the same origin, media is served from `/media`.
 */
const ADMIN_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

const SECURITY_HEADERS = {
  'content-security-policy': ADMIN_CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
};

/**
 * Serves the built admin SPA under `basePath` (e.g. `/admin`). Unknown paths
 * without a file extension fall back to `index.html` (client-side routing).
 * Paths are resolved inside `rootDir` only; traversal attempts get 404.
 */
export function createAdminStaticHandler(options: { rootDir: string; basePath: string }) {
  const root = resolve(options.rootDir);
  const base = options.basePath.replace(/\/+$/, '');

  const fileResponse = async (path: string, request: Request): Promise<Response | null> => {
    try {
      const info = await stat(path);
      if (!info.isFile()) return null;
      const body = request.method === 'HEAD' ? null : await readFile(path);
      const immutable = path.includes(`${sep}assets${sep}`);
      return new Response(body, {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          'content-type': CONTENT_TYPES[extname(path)] ?? 'application/octet-stream',
          'content-length': String(info.size),
          // Hashed build assets never change; index.html must always revalidate.
          'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        },
      });
    } catch {
      return null;
    }
  };

  return {
    matches(pathname: string): boolean {
      return pathname === base || pathname.startsWith(`${base}/`);
    },
    async handle(request: Request): Promise<Response> {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
      }
      const url = new URL(request.url);
      if (url.pathname === base) {
        return new Response(null, { status: 308, headers: { location: `${base}/` } });
      }
      let relative: string;
      try {
        relative = decodeURIComponent(url.pathname.slice(base.length + 1));
      } catch {
        return new Response('Not Found', { status: 404 });
      }
      const target = resolve(root, relative === '' ? 'index.html' : relative);
      if (target !== root && !target.startsWith(root + sep)) {
        return new Response('Not Found', { status: 404 });
      }
      const direct = await fileResponse(target, request);
      if (direct) return direct;
      // SPA fallback only for route-like paths, never for missing assets.
      if (extname(relative) === '') {
        const index = await fileResponse(resolve(root, 'index.html'), request);
        if (index) return index;
      }
      return new Response('Not Found', { status: 404 });
    },
  };
}
