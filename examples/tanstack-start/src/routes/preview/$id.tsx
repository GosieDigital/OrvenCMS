import { useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { ArrowLeftIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { MarkdownView } from '@/components/markdown/markdown-view';
import { CodeBlock } from '@/components/markdown/code-block';
import { StatusBadge } from '@/components/app/status-badge';
import { CONTENT_TYPE_LABELS, readingMinutes } from '@/lib/domain';
import { formatDate } from '@/lib/format';
import { contentDetailQuery, shellQuery } from '@/lib/queries';
import type { ContentDetail } from '@/lib/types';

/**
 * Public-style preview of an entry, outside the admin shell, rendered exactly as a reader would
 * see it: Newsreader body, the stored Markdown through TanStack Markdown, code fences through
 * TanStack Highlight. The "Delivery JSON" view shows the payload a frontend would receive.
 */
export const Route = createFileRoute('/preview/$id')({
  beforeLoad: async ({ context }) => {
    const shell = await context.queryClient.ensureQueryData(shellQuery);
    return { workspaceId: shell.workspace.id, workspaceName: shell.workspace.name };
  },
  loader: async ({ context, params }) => {
    const entry = await context.queryClient.ensureQueryData(
      contentDetailQuery(context.workspaceId, params.id),
    );
    return { title: entry.title, description: entry.seoDescription || entry.excerpt };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `Preview: ${loaderData?.title ?? 'Entry'}` },
      { name: 'description', content: loaderData?.description ?? '' },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: PreviewPage,
});

function deliveryPayload(entry: ContentDetail) {
  return {
    id: entry.id,
    type: entry.type,
    slug: entry.slug,
    status: entry.status,
    title: entry.title,
    excerpt: entry.excerpt,
    publishedAt: entry.publishedAt,
    updatedAt: entry.updatedAt,
    author: { id: entry.authorId, name: entry.authorName },
    category: entry.categoryId ? { id: entry.categoryId, name: entry.categoryName } : null,
    tags: entry.tags.map((t) => t.slug),
    featuredImage: entry.featuredMedia
      ? {
          url: entry.featuredMedia.url,
          alt: entry.featuredMedia.alt,
          width: entry.featuredMedia.width,
          height: entry.featuredMedia.height,
        }
      : null,
    seo: {
      title: entry.seoTitle || entry.title,
      description: entry.seoDescription || entry.excerpt,
    },
    body: { format: 'markdown', source: entry.body },
  };
}

function PreviewPage() {
  const { id } = Route.useParams();
  const { workspaceId, workspaceName } = Route.useRouteContext();
  const { data: entry } = useSuspenseQuery(contentDetailQuery(workspaceId, id));
  const [view, setView] = useState<'page' | 'json'>('page');

  return (
    <div className="min-h-svh bg-background">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-border bg-background/95 px-4 py-2 text-sm backdrop-blur">
        <Button variant="ghost" size="sm" render={<Link to="/content/$id" params={{ id }} />}>
          <ArrowLeftIcon data-icon="inline-start" />
          Back to editor
        </Button>
        <span className="text-muted-foreground">Preview, not public</span>
        <StatusBadge status={entry.status} />
        <ToggleGroup
          className="ml-auto"
          size="sm"
          aria-label="Preview format"
          value={[view]}
          onValueChange={(next) => {
            const [first] = next;
            if (first === 'page' || first === 'json') setView(first);
          }}
        >
          <ToggleGroupItem value="page">Page</ToggleGroupItem>
          <ToggleGroupItem value="json">Delivery JSON</ToggleGroupItem>
        </ToggleGroup>
      </div>

      {view === 'json' ? (
        <div className="mx-auto max-w-4xl px-4 py-10">
          <CodeBlock
            code={JSON.stringify(deliveryPayload(entry), null, 2)}
            lang="json"
            title={`GET /content/${entry.slug}`}
            lineNumbers
          />
        </div>
      ) : (
        <article className="mx-auto max-w-[44rem] px-5 py-12 md:py-20">
          <header className="mb-10">
            <p className="mb-4 text-sm text-muted-foreground">
              {workspaceName} · {entry.categoryName ?? CONTENT_TYPE_LABELS[entry.type]}
            </p>
            <h1 className="font-serif text-4xl leading-[1.1] font-medium text-balance md:text-5xl">
              {entry.title}
            </h1>
            {entry.excerpt ? (
              <p className="mt-5 font-serif text-xl leading-snug text-pretty text-muted-foreground">
                {entry.excerpt}
              </p>
            ) : null}
            <p className="mt-6 border-t border-border pt-3 text-sm">
              By <span className="font-medium">{entry.authorName}</span>
              <span className="text-muted-foreground">
                {' '}
                · {entry.publishedAt ? formatDate(entry.publishedAt) : 'Unpublished'} ·{' '}
                {readingMinutes(entry.wordCount)} min read
              </span>
            </p>
          </header>
          {entry.featuredMedia ? (
            <figure className="-mx-5 mb-10 md:-mx-16">
              <img
                src={entry.featuredMedia.url}
                alt={entry.featuredMedia.alt}
                width={entry.featuredMedia.width ?? undefined}
                height={entry.featuredMedia.height ?? undefined}
                className="w-full"
              />
              {entry.featuredMedia.title ? (
                <figcaption className="mt-2 px-5 text-xs text-muted-foreground md:px-16">
                  {entry.featuredMedia.title}
                </figcaption>
              ) : null}
            </figure>
          ) : null}
          {entry.body.trim() ? (
            <MarkdownView source={entry.body} className="text-lg" />
          ) : (
            <p className="text-muted-foreground">This entry has no body yet.</p>
          )}
          {entry.tags.length > 0 ? (
            <footer className="mt-12 flex flex-wrap gap-2 border-t border-border pt-4 text-sm">
              {entry.tags.map((tag) => (
                <span
                  key={tag.id}
                  className="border border-border px-2 py-0.5 text-muted-foreground"
                >
                  {tag.name}
                </span>
              ))}
            </footer>
          ) : null}
        </article>
      )}
    </div>
  );
}
