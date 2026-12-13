// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { HighlightMatches } from './highlight-matches';
import { StatusBadge } from './status-badge';

describe('HighlightMatches', () => {
  it('wraps each match in <mark> and keeps the full text', () => {
    const { container } = render(
      <HighlightMatches text="Bread and more bread" terms={['bread']} />,
    );
    const marks = container.querySelectorAll('mark');
    expect(marks).toHaveLength(2);
    expect(marks[0]?.textContent).toBe('Bread');
    expect(container.textContent).toBe('Bread and more bread');
  });

  it('renders plain text without terms', () => {
    const { container } = render(<HighlightMatches text="Oysters" terms={[]} />);
    expect(container.querySelector('mark')).toBeNull();
    expect(container.textContent).toBe('Oysters');
  });
});

describe('StatusBadge', () => {
  it('names the status in words, not colour alone', () => {
    const { getByText } = render(<StatusBadge status="in_review" />);
    expect(getByText('In review').getAttribute('data-status')).toBe('in_review');
  });
});
