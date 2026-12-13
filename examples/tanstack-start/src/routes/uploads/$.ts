import { createFileRoute } from '@tanstack/react-router';

/**
 * Real HTTP endpoint (not a server function): serves uploaded files from the storage adapter so
 * <img src> and copied URLs work. Files are served with a sandboxing CSP and nosniff so an
 * uploaded SVG cannot run script in this origin.
 */
export const Route = createFileRoute('/uploads/$')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const key = params._splat ?? '';
        const [{ getInfrastructure }, { getShowcaseMode }] = await Promise.all([
          import('@/server/context.server'),
          import('@/server/config.server'),
        ]);
        // Connected mode serves media from the OrvenCMS server, never from local disk.
        if (getShowcaseMode() !== 'demo') return new Response('Not found', { status: 404 });
        const { repo, storage } = getInfrastructure();
        const media = repo.media.findByStorageKey(key);
        if (!media) return new Response('Not found', { status: 404 });
        const bytes = await storage.get(key);
        if (!bytes) return new Response('Not found', { status: 404 });
        return new Response(new Uint8Array(bytes), {
          headers: {
            'Content-Type': media.mimeType,
            'Content-Length': String(bytes.byteLength),
            'Cache-Control': 'private, max-age=3600',
            'Content-Security-Policy':
              "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'",
            'X-Content-Type-Options': 'nosniff',
            'Content-Disposition': `inline; filename="${(key.split('/').pop() ?? 'file').replace(/[^\w.-]/g, '_')}"`,
          },
        });
      },
    },
  },
});
