import { useRef, useState } from 'react';
import { useDebouncedValue } from '@tanstack/react-pacer';
import {
  BoldIcon,
  CodeIcon,
  Heading2Icon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  QuoteIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { MarkdownView } from '@/components/markdown/markdown-view';
import { countWords, readingMinutes } from '@/lib/domain';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

type Mode = 'write' | 'preview' | 'split';

interface Edit {
  label: string;
  icon: typeof BoldIcon;
  apply: (selected: string) => { text: string; select?: [number, number] };
}

const wrap = (marker: string, placeholder: string) => (selected: string) => {
  const inner = selected || placeholder;
  return {
    text: `${marker}${inner}${marker}`,
    select: [marker.length, marker.length + inner.length] as [number, number],
  };
};
const prefixLines = (prefix: (i: number) => string, placeholder: string) => (selected: string) => {
  const lines = (selected || placeholder).split('\n');
  return { text: lines.map((line, i) => `${prefix(i)}${line}`).join('\n') };
};

const EDITS: Edit[] = [
  { label: 'Bold', icon: BoldIcon, apply: wrap('**', 'bold text') },
  { label: 'Italic', icon: ItalicIcon, apply: wrap('_', 'italic text') },
  { label: 'Heading', icon: Heading2Icon, apply: prefixLines(() => '## ', 'Heading') },
  {
    label: 'Link',
    icon: LinkIcon,
    apply: (selected) => {
      const label = selected || 'link text';
      return { text: `[${label}](https://)`, select: [label.length + 3, label.length + 11] };
    },
  },
  {
    label: 'Image',
    icon: ImageIcon,
    apply: (selected) => ({ text: `![${selected || 'Describe the image'}](/uploads/…)` }),
  },
  { label: 'Quote', icon: QuoteIcon, apply: prefixLines(() => '> ', 'Quotation') },
  { label: 'Bulleted list', icon: ListIcon, apply: prefixLines(() => '- ', 'List item') },
  {
    label: 'Numbered list',
    icon: ListOrderedIcon,
    apply: prefixLines((i) => `${i + 1}. `, 'List item'),
  },
  {
    label: 'Code block',
    icon: CodeIcon,
    apply: (selected) => ({ text: `\n\`\`\`ts\n${selected || 'const example = true;'}\n\`\`\`\n` }),
  },
];

/**
 * Markdown body editor: a plain textarea with formatting shortcuts in a toolbar, and a preview
 * rendered by TanStack Markdown. The preview follows the text through a short Pacer debounce so
 * typing never waits for a re-render of a long article.
 */
export function MarkdownInput({
  id,
  value,
  onChange,
  onBlur,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  invalid?: boolean;
}) {
  const [mode, setMode] = useState<Mode>('write');
  const ref = useRef<HTMLTextAreaElement>(null);
  const [previewSource, previewDebouncer] = useDebouncedValue(
    value,
    { wait: 150, key: 'markdown-preview' },
    (state) => ({ isPending: state.isPending }),
  );
  const words = countWords(value);

  const applyEdit = (edit: Edit) => {
    const textarea = ref.current;
    if (!textarea) return;
    const { selectionStart: start, selectionEnd: end } = textarea;
    const result = edit.apply(value.slice(start, end));
    const next = value.slice(0, start) + result.text + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      textarea.focus();
      const [from, to] = result.select ?? [result.text.length, result.text.length];
      textarea.setSelectionRange(start + from, start + to);
    });
  };

  return (
    <div className={cn('flex flex-col border border-input', invalid && 'border-destructive')}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-1.5 py-1">
        <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center">
          {EDITS.map((edit) => (
            <Tooltip key={edit.label}>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={edit.label}
                    disabled={mode === 'preview'}
                    onClick={() => applyEdit(edit)}
                  >
                    <edit.icon />
                  </Button>
                }
              />
              <TooltipContent>{edit.label}</TooltipContent>
            </Tooltip>
          ))}
        </div>
        <ToggleGroup
          aria-label="Editor view"
          size="sm"
          value={[mode]}
          onValueChange={(next) => {
            const [first] = next;
            if (first === 'write' || first === 'preview' || first === 'split') setMode(first);
          }}
        >
          <ToggleGroupItem value="write">Write</ToggleGroupItem>
          <ToggleGroupItem value="split" className="hidden lg:inline-flex">
            Split
          </ToggleGroupItem>
          <ToggleGroupItem value="preview">Preview</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className={cn('grid min-h-[28rem]', mode === 'split' && 'lg:grid-cols-2')}>
        {mode !== 'preview' ? (
          <textarea
            ref={ref}
            id={id}
            value={value}
            aria-invalid={invalid || undefined}
            onChange={(event) => onChange(event.target.value)}
            onBlur={onBlur}
            spellCheck
            className="min-h-[28rem] w-full resize-y bg-transparent p-4 font-mono text-sm leading-relaxed outline-none"
            placeholder="Write in Markdown. Headings, lists, links, images, tables and fenced code are supported."
          />
        ) : null}
        {mode !== 'write' ? (
          <div
            className={cn(
              'max-h-[48rem] overflow-y-auto p-6',
              mode === 'split' && 'border-t border-border lg:border-t-0 lg:border-l',
              previewDebouncer.state.isPending && 'opacity-80',
            )}
            aria-label="Preview"
          >
            {previewSource.trim() ? (
              <MarkdownView source={previewSource} />
            ) : (
              <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>
            )}
          </div>
        ) : null}
      </div>
      <div className="flex justify-between border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
        <span>Markdown</span>
        <span className="num">
          {formatNumber(words)} words · {readingMinutes(words)} min read
        </span>
      </div>
    </div>
  );
}
