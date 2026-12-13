import { createHighlighter } from '@tanstack/highlight/core';
import { createTanStackMarkdownHighlighter } from '@tanstack/highlight/markdown';
import { css } from '@tanstack/highlight/languages/css';
import { html } from '@tanstack/highlight/languages/html';
import { json } from '@tanstack/highlight/languages/json';
import { markdown } from '@tanstack/highlight/languages/markdown';
import { shell } from '@tanstack/highlight/languages/shell';
import { ts } from '@tanstack/highlight/languages/ts';
import { tsx } from '@tanstack/highlight/languages/tsx';
import { yaml } from '@tanstack/highlight/languages/yaml';

/**
 * One isomorphic highlighter for the whole app: Markdown code fences in previews, the delivery
 * JSON payload, and the developer-tools snippets. Only the languages registered here ship in
 * the bundle; anything else falls back to plain text.
 */
export const highlighter = createHighlighter({
  languages: [css, html, json, markdown, shell, ts, tsx, yaml],
});

/** Adapter for @tanstack/markdown's `highlighter` render option. */
export const markdownHighlighter = createTanStackMarkdownHighlighter(highlighter);
