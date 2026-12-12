import { createFileRoute } from '@tanstack/react-router';

/** The OrvenCMS public media path: /media/<organization>/<asset>.<ext>. */
const MEDIA_KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(?:jpg|jpeg|png|webp|gif|avif)$/;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

/**
 * Connected mode: same-origin thumbnails for OrvenCMS images.
 *
 * OrvenCMS serves `/media/*` publicly, and its handler asks for
 * `Cross-Origin-Resource-Policy: cross-origin`, but the API's global `secureHeaders()` middleware
 * overwrites that with `same-origin`, so browsers refuse to show the images on any other origin
 * (see docs/SDK-DISCOVERY.md). Until that is fixed upstream, this route fetches the public file
 * from the configured server (no token is sent: the path is public) and serves images only.
 * Copied URLs still point at OrvenCMS itself.
 */
export const Route = createFileRoute('/orven-media/$')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const key = params._splat ?? '';
        const { getShowcaseConfig } = await import('@/server/config.server');
        const config = getShowcaseConfig();
        if (config.mode !== 'connected' || !MEDIA_KEY.test(key)) {
          return new Response('Not found', { status: 404 });
        }
        let upstream: Response;
        try {
          upstream = await fetch(`${config.apiUrl}/media/${key}`, { redirect: 'error' });
        } catch {
          return new Response('Bad gateway', { status: 502 });
        }
        const type = upstream.headers.get('content-type') ?? '';
        if (!upstream.ok || !IMAGE_TYPES.has(type)) {
          return new Response('Not found', { status: 404 });
        }
        return new Response(upstream.body, {
          headers: {
            'Content-Type': type,
            'Cache-Control': 'private, max-age=3600',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'X-Content-Type-Options': 'nosniff',
          },
        });
      },
    },
  },
});
