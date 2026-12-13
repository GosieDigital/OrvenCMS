import { useState } from 'react';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { createHighlightedCodeBlockProps } from '@tanstack/highlight/react';
import { Button } from '@/components/ui/button';
import { highlighter } from '@/integrations/highlight';
import { cn } from '@/lib/utils';

/** A highlighted, copyable code block (TanStack Highlight). Used for JSON payloads and snippets. */
export function CodeBlock({
  code,
  lang,
  title,
  className,
  lineNumbers = false,
}: {
  code: string;
  lang: string;
  title?: string;
  className?: string;
  lineNumbers?: boolean;
}) {
  const block = createHighlightedCodeBlockProps({ code, lang, title, lineNumbers, highlighter });
  const [copied, setCopied] = useState(false);
  return (
    <figure className={cn('orven-code relative border border-border bg-muted/40', className)}>
      <figcaption className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
        <span className="font-mono">{block.title ?? block.lang}</span>
        <Button
          variant="ghost"
          size="xs"
          onClick={async () => {
            await navigator.clipboard.writeText(block.copyText);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <CheckIcon data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </figcaption>
      <div
        className="overflow-x-auto p-3 font-mono text-xs leading-relaxed [&_pre]:m-0"
        // Trusted: produced by TanStack Highlight, which escapes the source text.
        dangerouslySetInnerHTML={{ __html: block.htmlMarkup }}
      />
    </figure>
  );
}
