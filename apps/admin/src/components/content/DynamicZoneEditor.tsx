import type { BlockDefinitionDto, BlockInstanceDto, FieldDefinitionDto } from '@orven/sdk';
import { useState, type DragEvent } from 'react';
import {
  allowedBlocks,
  blockAvailability,
  blockSummary,
  createBlockInstance,
  duplicateBlockInstance,
  insertItem,
  maxBlocksFor,
  moveItem,
  templateForZone,
} from '../../lib/content';
import { Badge, Button, FieldGroup } from '../ui';
import { BlockPicker } from './BlockPicker';
import { FieldsEditor, issuesAt, type EditorContext, type Path } from './FieldEditor';

function asBlocks(value: unknown): BlockInstanceDto[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is BlockInstanceDto =>
          item !== null &&
          typeof item === 'object' &&
          typeof (item as BlockInstanceDto).id === 'string' &&
          typeof (item as BlockInstanceDto).type === 'string',
      )
    : [];
}

/**
 * Page builder for a dynamic zone: an ordered list of blocks with drag and
 * drop (native HTML5) plus keyboard-accessible move buttons, a block picker
 * that inserts at the end or above any block, duplicate, hide and remove. Template rules are shown as guidance; the
 * server enforces them on save and publish.
 */
export function DynamicZoneEditor(props: {
  field: FieldDefinitionDto;
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  context: EditorContext;
  path: Path;
  error: string | undefined;
  disabled: boolean;
}) {
  const { context } = props;
  const blocks = asBlocks(props.value);
  const template = templateForZone(context.template, props.field);
  const candidates = allowedBlocks(context.schema, props.field, template);
  const maxBlocks = maxBlocksFor(context.schema, props.field, template);
  /** Position the block picker inserts at; `null` while the picker is closed. */
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');

  const definition = (type: string): BlockDefinitionDto | undefined =>
    context.schema.blocks.find((block) => block.type === type);
  const nameOf = (instance: BlockInstanceDto, index: number) =>
    `${definition(instance.type)?.label ?? instance.type} (block ${String(index + 1)})`;

  const update = (next: BlockInstanceDto[]) => props.onChange(next);

  const move = (from: number, to: number) => {
    const instance = blocks[from];
    if (!instance || to < 0 || to >= blocks.length) return;
    update(moveItem(blocks, from, to));
    setAnnouncement(
      `${definition(instance.type)?.label ?? instance.type} moved to position ${String(to + 1)} of ${String(blocks.length)}`,
    );
  };

  const onDrop = (event: DragEvent, index: number) => {
    event.preventDefault();
    if (dragIndex !== null) move(dragIndex, index);
    setDragIndex(null);
    setDropIndex(null);
  };

  const rules: string[] = [];
  if (template) {
    if (template.firstBlock) rules.push(`Starts with: ${template.firstBlock.join(' or ')}`);
    if (template.requiredBlocks.length > 0)
      rules.push(`Required: ${template.requiredBlocks.join(', ')}`);
    if (template.uniqueBlocks.length > 0)
      rules.push(`At most once: ${template.uniqueBlocks.join(', ')}`);
  }
  rules.push(`Up to ${String(maxBlocks)} blocks`);

  return (
    <FieldGroup label={props.label} error={props.error} className="zone">
      <p className="field__hint">
        {template ? `${template.label} template · ` : ''}
        {rules.join(' · ')}
      </p>
      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>
      {blocks.length === 0 && (
        <div className="zone__empty">
          <p className="muted">No blocks yet. Add the first block to start building the page.</p>
        </div>
      )}
      <ol className="block-list">
        {blocks.map((instance, index) => {
          const block = definition(instance.type);
          const name = nameOf(instance, index);
          const isCollapsed = collapsed.has(instance.id);
          const blockPath = [...props.path, index];
          const blockError = issuesAt(context, blockPath);
          const locked =
            props.disabled || (block?.permission !== undefined && !context.can(block.permission));
          const summary = blockSummary(instance);
          return (
            <li
              key={instance.id}
              className={[
                'block-card',
                instance.hidden ? 'block-card--hidden' : '',
                dragIndex === index ? 'block-card--dragging' : '',
                dropIndex === index && dragIndex !== index ? 'block-card--drop' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-label={name}
              data-block-type={instance.type}
              onDragOver={(event) => {
                if (dragIndex === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setDropIndex(index);
              }}
              onDrop={(event) => onDrop(event, index)}
            >
              <div
                className="block-card__header"
                draggable={!props.disabled}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', instance.id);
                  setDragIndex(index);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDropIndex(null);
                }}
              >
                <span className="block-card__handle" aria-hidden="true" title="Drag to reorder">
                  ⠿
                </span>
                <div className="block-card__title">
                  <strong>{block?.label ?? instance.type}</strong>
                  {summary && <span className="muted block-card__summary">{summary}</span>}
                </div>
                {instance.hidden && <Badge>Hidden</Badge>}
                <div className="block-card__actions" role="group" aria-label={`${name} actions`}>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`Insert block above ${name}`}
                    title="Insert a block above"
                    disabled={props.disabled || blocks.length >= maxBlocks}
                    onClick={() => setInsertAt(index)}
                  >
                    + Above
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`Move ${name} up`}
                    disabled={props.disabled || index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`Move ${name} down`}
                    disabled={props.disabled || index === blocks.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    ↓
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`Duplicate ${name}`}
                    disabled={
                      locked ||
                      !block ||
                      !blockAvailability(block, blocks, { template, maxBlocks, can: context.can })
                        .available
                    }
                    onClick={() =>
                      update(
                        insertItem(
                          blocks,
                          index + 1,
                          duplicateBlockInstance(instance, block, context.schema),
                        ),
                      )
                    }
                  >
                    Duplicate
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`${instance.hidden ? 'Show' : 'Hide'} ${name}`}
                    aria-pressed={instance.hidden === true}
                    disabled={locked}
                    onClick={() =>
                      update(
                        blocks.map((candidate, position) => {
                          if (position !== index) return candidate;
                          if (candidate.hidden) {
                            const { hidden: _hidden, ...visible } = candidate;
                            return visible;
                          }
                          return { ...candidate, hidden: true };
                        }),
                      )
                    }
                  >
                    {instance.hidden ? 'Show' : 'Hide'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-label={`Remove ${name}`}
                    disabled={locked}
                    onClick={() => {
                      update(blocks.filter((_, position) => position !== index));
                      setAnnouncement(`${name} removed`);
                    }}
                  >
                    Remove
                  </Button>
                  <Button
                    variant="ghost"
                    size="small"
                    aria-expanded={!isCollapsed}
                    aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${name}`}
                    onClick={() =>
                      setCollapsed((current) => {
                        const next = new Set(current);
                        if (next.has(instance.id)) next.delete(instance.id);
                        else next.add(instance.id);
                        return next;
                      })
                    }
                  >
                    {isCollapsed ? '▸' : '▾'}
                  </Button>
                </div>
              </div>
              {blockError && <p className="field__error block-card__error">{blockError}</p>}
              {!isCollapsed && (
                <div className="block-card__body">
                  {block ? (
                    <FieldsEditor
                      fields={block.fields}
                      value={instance.data}
                      onChange={(data) =>
                        update(
                          blocks.map((candidate, position) =>
                            position === index ? { ...candidate, data } : candidate,
                          ),
                        )
                      }
                      context={context}
                      path={[...blockPath, 'data']}
                      disabled={locked}
                    />
                  ) : (
                    <p className="field__error">
                      The block type “{instance.type}” is no longer available. It is not delivered;
                      remove it or ask a developer to restore it.
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div>
        <Button
          variant="secondary"
          disabled={props.disabled || blocks.length >= maxBlocks}
          onClick={() => setInsertAt(blocks.length)}
        >
          + Add block
        </Button>
      </div>
      <BlockPicker
        open={insertAt !== null}
        onClose={() => setInsertAt(null)}
        blocks={candidates}
        availability={(block) =>
          blockAvailability(block, blocks, { template, maxBlocks, can: context.can })
        }
        onPick={(block) => {
          const position = Math.min(insertAt ?? blocks.length, blocks.length);
          update(insertItem(blocks, position, createBlockInstance(block)));
          setInsertAt(null);
          setAnnouncement(
            `${block.label} added at position ${String(position + 1)} of ${String(blocks.length + 1)}`,
          );
        }}
      />
    </FieldGroup>
  );
}
