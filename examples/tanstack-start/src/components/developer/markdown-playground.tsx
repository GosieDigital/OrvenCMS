import { useState } from 'react';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SimpleSelect } from '@/components/app/simple-select';
import { CodeBlock } from '@/components/markdown/code-block';
import { MarkdownView } from '@/components/markdown/markdown-view';

const SAMPLE = `## Brown butter, three ways

Brown butter is **whole butter** cooked until the milk solids toast. Read the
[guide](https://example.com) or try the snippet below.

- Foam, then quiet, then *hazelnut*
- Strain through muslin
- Keep it warm, never hot

\`\`\`ts
export function brown(butter: number, minutes = 6) {
  return { butter, minutes, done: minutes >= 6 };
}
\`\`\`

> Raw HTML such as <script>alert(1)</script> is shown as text, not run.
`;

const CODE_SAMPLES = {
  tsx: `import { useQuery } from '@tanstack/react-query';

export function Entry({ id }: { id: string }) {
  const { data } = useQuery(contentDetailQuery(ws, id));
  return <h1>{data?.title ?? 'Loading…'}</h1>;
}`,
  json: `{
  "id": "ent_journal_0001",
  "status": "published",
  "tags": ["fermentation", "bakery"]
}`,
  css: `.orven-prose h2 {
  font-family: var(--font-serif);
  text-wrap: balance;
}`,
  shell: `pnpm install
pnpm db:seed && pnpm dev`,
  yaml: `workspace: harbour-hearth
locales: [en-GB]
preview: https://journal.example`,
} as const;
type Lang = keyof typeof CODE_SAMPLES;
const LANG_OPTIONS = (Object.keys(CODE_SAMPLES) as Lang[]).map((l) => ({ value: l, label: l }));

/** TanStack Markdown renders the source; TanStack Highlight colours fenced code at render time. */
export function MarkdownPlayground() {
  const [source, setSource] = useState(SAMPLE);
  const [preview] = useDebouncedValue(source, { wait: 150 });
  const [lang, setLang] = useState<Lang>('tsx');
  return (
    <div className="flex flex-col gap-8">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="md-source">Markdown</Label>
          <Textarea
            id="md-source"
            rows={18}
            value={source}
            onChange={(event) => setSource(event.target.value)}
            className="font-mono text-xs"
          />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Rendered</span>
          <div className="min-h-0 flex-1 overflow-auto border border-border p-4">
            <MarkdownView source={preview} />
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium">Highlighted code</span>
          <SimpleSelect
            size="sm"
            ariaLabel="Language"
            className="w-28"
            value={lang}
            options={LANG_OPTIONS}
            onChange={(v) => v && setLang(v)}
          />
        </div>
        <CodeBlock code={CODE_SAMPLES[lang]} lang={lang} lineNumbers />
      </div>
    </div>
  );
}
