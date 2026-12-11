import type { BlockDefinitionDto } from '@orven/sdk';
import { useState } from 'react';
import { blockSearchMatches, groupByCategory, type BlockAvailability } from '../../lib/content';
import { Dialog } from '../ui';

/**
 * Drawer listing the blocks a zone accepts, grouped by category, with a
 * search. Blocks that cannot be added right now (template rules, limits,
 * permissions) stay visible but disabled, with the reason.
 */
export function BlockPicker(props: {
  open: boolean;
  onClose: () => void;
  blocks: readonly BlockDefinitionDto[];
  availability: (block: BlockDefinitionDto) => BlockAvailability;
  onPick: (block: BlockDefinitionDto) => void;
}) {
  const [query, setQuery] = useState('');
  const visible = props.blocks.filter((block) => blockSearchMatches(block, query));
  const groups = groupByCategory(visible);

  return (
    <Dialog
      open={props.open}
      onClose={() => {
        setQuery('');
        props.onClose();
      }}
      title="Add a block"
      description="Choose a section to add to the page."
    >
      <label className="field">
        <span className="field__label">Search blocks</span>
        <input
          className="input"
          type="search"
          data-autofocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {groups.length === 0 && <p className="muted">No blocks match “{query}”.</p>}
      {groups.map(([category, blocks]) => (
        <section key={category} className="picker__group" aria-label={category}>
          <h3 className="picker__category">{category}</h3>
          <ul className="picker__list">
            {blocks.map((block) => {
              const availability = props.availability(block);
              const reasonId = `block-reason-${block.type}`;
              return (
                <li key={block.type}>
                  <button
                    type="button"
                    className="picker__item"
                    disabled={!availability.available}
                    aria-describedby={availability.reason ? reasonId : undefined}
                    onClick={() => {
                      setQuery('');
                      props.onPick(block);
                    }}
                  >
                    <span className="picker__icon" aria-hidden="true">
                      {block.label.charAt(0)}
                    </span>
                    <span className="picker__text">
                      <span className="picker__label">{block.label}</span>
                      {block.description && (
                        <span className="picker__description">{block.description}</span>
                      )}
                      {availability.reason && (
                        <span id={reasonId} className="picker__reason">
                          {availability.reason}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </Dialog>
  );
}
