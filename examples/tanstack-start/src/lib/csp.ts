/**
 * The showcase's Content-Security-Policy. `src/start.ts` sends it on every response; the router
 * puts the same per-request nonce on the scripts and styles it renders (`src/router.tsx`).
 * `docs/SECURITY.md` ("Content-Security-Policy") explains each directive. Change both together.
 *
 * Pure and dependency-free, so it can be unit-tested and imported from `start.ts`.
 */

export interface PolicyOptions {
  /** The per-request nonce: base64 or hex, at least 128 bits. */
  nonce: string;
  /**
   * Origins images may load from besides this one: in connected mode the OrvenCMS API and any
   * media origin it hands out (`ORVEN_SHOWCASE_MEDIA_ORIGINS`). Each must be a bare origin.
   */
  imageOrigins?: readonly string[];
}

const NONCE_PATTERN = /^[A-Za-z0-9+/_-]{22,}={0,2}$/;
const ORIGIN_PATTERN =
  /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$|^https?:\/\/\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/;

/** 16 random bytes in hex: a fresh nonce for one response. */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Builds the page policy. Throws on a malformed nonce or origin rather than emitting a policy
 * that a value could widen (a space or `;` in either would add sources or directives).
 */
export function buildContentSecurityPolicy({ nonce, imageOrigins = [] }: PolicyOptions): string {
  if (!NONCE_PATTERN.test(nonce)) throw new Error('Invalid CSP nonce.');
  for (const origin of imageOrigins) {
    if (!ORIGIN_PATTERN.test(origin)) throw new Error('Invalid CSP image origin.');
  }
  const directives: [string, ...string[]][] = [
    // Everything not listed below is refused: frames, workers, media, objects, manifests.
    ['default-src', "'none'"],
    // The app's own bundles, and the inline scripts the router renders (theme boot, hydration
    // data) with this response's nonce. No 'unsafe-inline', no 'unsafe-eval'.
    ['script-src', "'self'", `'nonce-${nonce}'`],
    // Stylesheets and <style> elements: the app's own CSS file and nonce-carrying elements.
    ['style-src', "'self'", `'nonce-${nonce}'`],
    // Inline `style="..."` attributes only (server-rendered sizes and CSS variables: sidebar
    // width, virtualized tables). An attribute styles one element and cannot run script or
    // define selectors; <style> elements and stylesheets stay nonce-only above.
    ['style-src-attr', "'unsafe-inline'"],
    // Same-origin images (demo uploads, favicon), `blob:` previews of files the user picked
    // for upload (`URL.createObjectURL`), and the API's media origins in connected mode.
    ['img-src', "'self'", 'blob:', ...imageOrigins],
    // Self-hosted @fontsource files.
    ['font-src', "'self'"],
    // Server functions are same-origin; the browser never calls the OrvenCMS API directly.
    ['connect-src', "'self'"],
    ['manifest-src', "'self'"],
    ['base-uri', "'none'"],
    // Forms post to server functions on this origin.
    ['form-action', "'self'"],
    // No one may frame the showcase (clickjacking); X-Frame-Options covers older browsers.
    ['frame-ancestors', "'none'"],
    ['object-src', "'none'"],
  ];
  return directives.map((parts) => parts.join(' ')).join('; ');
}

/**
 * The policy for responses that are not pages (server-function results, errors without a
 * document): they load nothing, so nothing is allowed.
 */
export const NON_DOCUMENT_POLICY = "default-src 'none'; base-uri 'none'; frame-ancestors 'none'";
