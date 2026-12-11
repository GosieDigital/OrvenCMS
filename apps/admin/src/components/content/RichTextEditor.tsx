import type { RichTextDocument } from '@orven/sdk';
import { useId } from 'react';
import {
  RICH_TEXT_KINDS,
  emptyRichText,
  isRichText,
  moveItem,
  nodeKind,
  nodeText,
  withNodeKind,
  withNodeText,
  type RichTextKind,
} from '../../lib/content';
import { Button } from '../ui';

/**
 * A deliberately small structured-text editor: the document is a list of
 * paragraphs, headings, quotes and lists (the server's rich text format, never
 * HTML). Inline formatting from other clients is preserved until the text of
 * that paragraph is edited.
 */
export function RichTextEditor(props: {
  label: string;
  value: unknown;
  onChange: (value: RichTextDocument | undefined) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const baseId = useId();
  const disabled = props.disabled === true;
  const document =
    isRichText(props.value) && props.value.content.length > 0 ? props.value : emptyRichText();
  const nodes = document.content;

  const update = (content: RichTextDocument['content']) => {
    const next: RichTextDocument = { type: 'doc', content };
    const empty = content.every((node) => nodeText(node).trim() === '');
    props.onChange(empty && content.length <= 1 ? undefined : next);
  };

  return (
    <div className={`richtext${props.invalid ? ' richtext--invalid' : ''}`}>
      {nodes.map((node, index) => {
        const kind = nodeKind(node);
        const textId = `${baseId}-text-${String(index)}`;
        const isList = kind === 'bullets' || kind === 'numbers';
        return (
          <div key={index} className="richtext__node">
            <div className="richtext__toolbar">
              <select
                className="select select--compact"
                aria-label={`${props.label}: style of paragraph ${String(index + 1)}`}
                value={kind}
                disabled={props.disabled}
                onChange={(event) =>
                  update(
                    nodes.map((candidate, position) =>
                      position === index
                        ? withNodeKind(candidate, event.target.value as RichTextKind)
                        : candidate,
                    ),
                  )
                }
              >
                {RICH_TEXT_KINDS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <Button
                variant="ghost"
                size="small"
                aria-label={`Move paragraph ${String(index + 1)} up`}
                disabled={disabled || index === 0}
                onClick={() => update(moveItem(nodes, index, index - 1))}
              >
                ↑
              </Button>
              <Button
                variant="ghost"
                size="small"
                aria-label={`Move paragraph ${String(index + 1)} down`}
                disabled={disabled || index === nodes.length - 1}
                onClick={() => update(moveItem(nodes, index, index + 1))}
              >
                ↓
              </Button>
              <Button
                variant="ghost"
                size="small"
                aria-label={`Remove paragraph ${String(index + 1)}`}
                disabled={disabled || nodes.length === 1}
                onClick={() => update(nodes.filter((_, position) => position !== index))}
              >
                ×
              </Button>
            </div>
            <textarea
              id={textId}
              className={`textarea richtext__text richtext__text--${kind}`}
              aria-label={`${props.label}: paragraph ${String(index + 1)}`}
              placeholder={isList ? 'One item per line' : 'Write text…'}
              value={nodeText(node)}
              disabled={props.disabled}
              rows={kind.startsWith('heading') ? 1 : 3}
              onChange={(event) =>
                update(
                  nodes.map((candidate, position) =>
                    position === index ? withNodeText(candidate, event.target.value) : candidate,
                  ),
                )
              }
            />
          </div>
        );
      })}
      <Button
        variant="secondary"
        size="small"
        disabled={props.disabled}
        onClick={() => update([...nodes, { type: 'paragraph', children: [] }])}
      >
        + Paragraph
      </Button>
    </div>
  );
}
