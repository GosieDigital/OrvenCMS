// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClientTable, clientColumnHelper } from './client-table';

interface Row {
  id: string;
  name: string;
  count: number;
}

const helper = clientColumnHelper<Row>();
const columns = helper.columns([
  helper.accessor('name', { header: 'Name' }),
  helper.accessor('count', { header: 'Count', meta: { align: 'right' } }),
]);
const data: Row[] = [
  { id: 'a', name: 'Bakery', count: 3 },
  { id: 'b', name: 'Cellar', count: 12 },
  { id: 'c', name: 'Allotment', count: 7 },
];

const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]?.textContent);

describe('ClientTable', () => {
  it('sorts by the initial sorting and toggles on header click', async () => {
    const user = userEvent.setup();
    render(
      <ClientTable
        caption="Test"
        data={data}
        columns={columns}
        getRowId={(r) => r.id}
        initialSorting={[{ id: 'count', desc: true }]}
        empty="Nothing"
      />,
    );
    expect(names()).toEqual(['Cellar', 'Allotment', 'Bakery']);
    expect(screen.getByRole('columnheader', { name: /Count/ }).getAttribute('aria-sort')).toBe(
      'descending',
    );

    await user.click(screen.getByRole('button', { name: /Name/ }));
    expect(names()).toEqual(['Allotment', 'Bakery', 'Cellar']);
  });

  it('filters rows with the global filter and shows the empty message', () => {
    const { rerender } = render(
      <ClientTable
        caption="Test"
        data={data}
        columns={columns}
        getRowId={(r) => r.id}
        globalFilter="cell"
        empty="Nothing"
      />,
    );
    expect(names()).toEqual(['Cellar']);
    rerender(
      <ClientTable
        caption="Test"
        data={data}
        columns={columns}
        getRowId={(r) => r.id}
        globalFilter="zzz"
        empty="Nothing"
      />,
    );
    expect(screen.getByText('Nothing')).toBeTruthy();
  });
});
