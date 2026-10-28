'use client';

// DataTable: the table equivalent of every chart (docs/design/ux/metricas.md §9). `th` with scope, sortable by a button in
// the header (`aria-sort`), numbers aligned to the right and tabular.
import { cn } from 'cn';
import { useMemo, useState, type ReactNode } from 'react';

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export interface Column<R> {
  readonly id: string;
  readonly header: string;
  readonly numeric?: boolean;
  /** Makes the column sortable. `null` goes to the end whatever the direction. */
  readonly sort?: (row: R) => number | string | null;
  readonly cell: (row: R) => ReactNode;
}

export interface DataTableProps<R> {
  readonly caption: string;
  readonly columns: readonly Column<R>[];
  readonly rows: readonly R[];
  readonly rowKey: (row: R) => string;
  /** Column and direction the table starts with (the order of `rows` otherwise). */
  readonly initialSort?: { readonly id: string; readonly direction: 'asc' | 'desc' };
  readonly className?: string;
}

interface SortState {
  readonly id: string;
  readonly direction: 'asc' | 'desc';
}

export function DataTable<R>({
  caption,
  columns,
  rows,
  rowKey,
  initialSort,
  className,
}: DataTableProps<R>) {
  const [sort, setSort] = useState<SortState | null>(initialSort ?? null);

  const sorted = useMemo(() => {
    const column = sort === null ? undefined : columns.find((c) => c.id === sort.id);
    if (sort === null || column?.sort === undefined) return rows;
    const read = column.sort;
    const factor = sort.direction === 'asc' ? 1 : -1;
    return rows
      .map((row, index) => ({ row, index, value: read(row) }))
      .sort((a, b) => {
        if (a.value === null || b.value === null)
          return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1;
        const order =
          typeof a.value === 'number' && typeof b.value === 'number'
            ? a.value - b.value
            : String(a.value).localeCompare(String(b.value), 'pt-BR');
        return order * factor || a.index - b.index;
      })
      .map((x) => x.row);
  }, [rows, columns, sort]);

  const toggle = (id: string): void => {
    setSort((current) =>
      current?.id === id
        ? { id, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { id, direction: 'desc' },
    );
  };

  return (
    <Table className={className}>
      <caption className="sr-only">{caption}</caption>
      <TableHeader>
        <TableRow>
          {columns.map((column) => {
            const active = sort?.id === column.id;
            const ariaSort = active
              ? sort.direction === 'asc'
                ? 'ascending'
                : 'descending'
              : column.sort === undefined
                ? undefined
                : 'none';
            return (
              <TableHead
                key={column.id}
                scope="col"
                aria-sort={ariaSort}
                className={cn(column.numeric === true && 'text-right')}
              >
                {column.sort === undefined ? (
                  column.header
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      toggle(column.id);
                    }}
                    className="-my-1 inline-flex min-h-6 items-center gap-1 rounded-control font-medium hover:text-fg-strong"
                  >
                    {column.header}
                    <span aria-hidden="true">
                      {active ? (sort.direction === 'asc' ? '▲' : '▼') : ''}
                    </span>
                  </button>
                )}
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((row) => (
          <TableRow key={rowKey(row)}>
            {columns.map((column, index) =>
              index === 0 ? (
                <TableHead key={column.id} scope="row" className="font-normal">
                  {column.cell(row)}
                </TableHead>
              ) : (
                <TableCell
                  key={column.id}
                  className={cn(column.numeric === true && 'text-right tabular-nums')}
                >
                  {column.cell(row)}
                </TableCell>
              ),
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
