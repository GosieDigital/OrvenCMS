import { splitByTerms } from '@/lib/search-terms';

/** Renders `text` with every occurrence of the search terms wrapped in <mark>. */
export function HighlightMatches({ text, terms }: { text: string; terms: readonly string[] }) {
  if (terms.length === 0) return <>{text}</>;
  return (
    <>
      {splitByTerms(text, terms).map((segment, index) =>
        segment.match ? (
          <mark key={index} className="orven-match">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}
