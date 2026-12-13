import { Markdown } from '@tanstack/markdown/react';
import type { MarkdownComponents } from '@tanstack/markdown/react';
import { markdownHighlighter } from '@/integrations/highlight';
import { cn } from '@/lib/utils';

const components = {
  a(props) {
    const external = props.href?.startsWith('http') ?? false;
    return (
      <a
        {...props}
        rel={external ? 'nofollow noopener noreferrer' : props.rel}
        target={external ? '_blank' : props.target}
      />
    );
  },
  img(props) {
    return <img {...props} loading="lazy" decoding="async" alt={props.alt ?? ''} />;
  },
} satisfies MarkdownComponents;

/**
 * Renders stored Markdown with TanStack Markdown (React nodes, no innerHTML for the document)
 * and highlights code fences with TanStack Highlight. Raw HTML in entries is not rendered.
 */
export function MarkdownView({ source, className }: { source: string; className?: string }) {
  return (
    <div className={cn('orven-prose', className)}>
      <Markdown components={components} highlighter={markdownHighlighter} headingAnchors>
        {source}
      </Markdown>
    </div>
  );
}
