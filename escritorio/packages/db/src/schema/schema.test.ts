import { getTableName, is, type SQL } from 'drizzle-orm';
import { SQLiteColumn, SQLiteTable, getTableConfig } from 'drizzle-orm/sqlite-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type EscritorioDb } from '../client.ts';
import * as schema from './index.ts';

/*
 * The Drizzle schema must describe exactly the database that the migrations build: tables, columns, types,
 * NOT NULL, defaults, primary keys, unique keys, foreign keys (with ON DELETE) and indexes (order, DESC).
 * STRICT, WITHOUT ROWID and CHECK constraints exist only in the DDL; they are asserted separately here and in
 * constraints.test.ts.
 */

let db: EscritorioDb;
beforeAll(() => {
  db = openDatabase({ path: ':memory:' });
});
afterAll(() => {
  db.close();
});

const tables: SQLiteTable[] = [];
for (const value of Object.values(schema) as unknown[]) {
  if (is(value, SQLiteTable)) tables.push(value);
}

interface DbColumn {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}
interface DbIndex {
  name: string;
  unique: number;
  origin: string;
  partial: number;
}

const WITHOUT_ROWID = ['agent_files', 'agent_model_tokens', 'agent_tool_stats', 'waves'];

function dbTables(): string[] {
  return (
    db.sqlite
      .prepare(
        "SELECT name FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((r) => r.name);
}

function dbColumns(table: string): DbColumn[] {
  return db.sqlite.pragma(`table_xinfo(${table})`) as DbColumn[];
}

function dbIndexes(table: string): DbIndex[] {
  return db.sqlite.pragma(`index_list(${table})`) as DbIndex[];
}

function indexColumns(index: string): { name: string | null; desc: number; key: number }[] {
  return (
    db.sqlite.pragma(`index_xinfo(${index})`) as {
      name: string | null;
      desc: number;
      key: number;
    }[]
  ).filter((c) => c.key === 1);
}

/** Column name and direction of an entry of a Drizzle index. */
function describeIndexColumn(column: SQLiteColumn | SQL): string {
  if (is(column, SQLiteColumn)) return `${column.name}:asc`;
  let name = '';
  let desc = false;
  for (const chunk of (column as SQL).queryChunks) {
    if (is(chunk, SQLiteColumn)) name = chunk.name;
    else if (typeof chunk === 'object' && 'value' in chunk) {
      desc ||= /\bdesc\b/i.test((chunk as { value: string[] }).value.join(''));
    }
  }
  return `${name}:${desc ? 'desc' : 'asc'}`;
}

describe('Drizzle schema == migrated database', () => {
  it('declares exactly the tables of the database', () => {
    expect(tables.map((t) => getTableName(t)).sort()).toEqual(dbTables());
  });

  it('every table is STRICT; WITHOUT ROWID exactly where intended', () => {
    const rows = db.sqlite
      .prepare(
        "SELECT name, strict, wr FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%'",
      )
      .all() as { name: string; strict: number; wr: number }[];
    for (const r of rows) {
      if (r.name === 'schema_migrations') continue;
      expect(r.strict, `${r.name} strict`).toBe(1);
      expect(r.wr === 1, `${r.name} without rowid`).toBe(WITHOUT_ROWID.includes(r.name));
    }
  });

  describe.each(tables.map((t) => [getTableName(t), t] as const))('table %s', (name, table) => {
    const config = getTableConfig(table);

    it('has the same columns, in order, with the same type, NOT NULL and default', () => {
      const actual = dbColumns(name);
      expect(config.columns.map((c) => c.name)).toEqual(actual.map((c) => c.name));
      config.columns.forEach((c, i) => {
        const col = actual[i];
        if (!col) throw new Error('missing column');
        expect(col.type.toLowerCase(), `${name}.${c.name} type`).toBe(c.getSQLType().toLowerCase());
        const notNull = col.notnull === 1 || col.pk > 0;
        expect(notNull, `${name}.${c.name} not null`).toBe(c.notNull || c.primary);
        const expectedDefault =
          c.default !== undefined
            ? typeof c.default === 'string'
              ? `'${c.default}'`
              : String(c.default)
            : null;
        expect(col.dflt_value, `${name}.${c.name} default`).toBe(expectedDefault);
      });
    });

    it('has the same primary key', () => {
      const actual = dbColumns(name)
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name);
      const composite = config.primaryKeys[0];
      const expected = composite
        ? composite.columns.map((c) => c.name)
        : config.columns.filter((c) => c.primary).map((c) => c.name);
      expect(actual).toEqual(expected);
    });

    it('has the same unique keys', () => {
      const actual = dbIndexes(name)
        .filter((i) => i.unique === 1 && i.origin !== 'pk')
        .map((i) =>
          indexColumns(i.name)
            .map((c) => c.name)
            .join(','),
        )
        .sort();
      const expected = [
        ...config.columns.filter((c) => c.isUnique).map((c) => c.name),
        ...config.uniqueConstraints.map((u) => u.columns.map((c) => c.name).join(',')),
        ...config.indexes
          .filter((i) => i.config.unique)
          .map((i) =>
            i.config.columns
              .map(describeIndexColumn)
              .map((s) => s.split(':')[0])
              .join(','),
          ),
      ].sort();
      expect(actual).toEqual(expected);
    });

    it('has the same secondary indexes (name, column order, direction)', () => {
      const actual = dbIndexes(name)
        .filter((i) => i.origin === 'c' && i.unique === 0)
        .map(
          (i) =>
            `${i.name}(${indexColumns(i.name)
              .map((c) => `${c.name ?? '?'}:${c.desc ? 'desc' : 'asc'}`)
              .join(',')})`,
        )
        .sort();
      const expected = config.indexes
        .filter((i) => !i.config.unique)
        .map((i) => `${i.config.name}(${i.config.columns.map(describeIndexColumn).join(',')})`)
        .sort();
      expect(actual).toEqual(expected);
      for (const i of config.indexes)
        expect(i.config.where, `${i.config.name} partial`).toBeUndefined();
    });

    it('has the same foreign keys and ON DELETE actions', () => {
      const actual = (
        db.sqlite.pragma(`foreign_key_list(${name})`) as {
          table: string;
          from: string;
          to: string;
          on_delete: string;
        }[]
      )
        .map((f) => `${f.from}->${f.table}.${f.to} ${f.on_delete}`)
        .sort();
      const expected = config.columns
        .flatMap((c) => {
          const found: string[] = [];
          for (const fk of config.foreignKeys) {
            const ref = fk.reference();
            ref.columns.forEach((col, i) => {
              if (col.name !== c.name) return;
              const target = ref.foreignColumns[i];
              found.push(
                `${c.name}->${getTableName(ref.foreignTable)}.${target?.name ?? '?'} ${(fk.onDelete ?? 'no action').toUpperCase()}`,
              );
            });
          }
          return found;
        })
        .sort();
      expect(actual).toEqual(expected);
    });
  });

  it('every foreign key column is the leftmost column of an index or of the primary key (cascade stays an index lookup)', () => {
    const problems: string[] = [];
    for (const name of dbTables()) {
      const fks = db.sqlite.pragma(`foreign_key_list(${name})`) as { from: string }[];
      const cols = dbColumns(name);
      const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
      const indexed = new Set<string>();
      const firstPk = pk[0];
      if (firstPk) indexed.add(firstPk.name);
      for (const idx of dbIndexes(name)) {
        const first = indexColumns(idx.name)[0]?.name;
        if (first) indexed.add(first);
      }
      for (const fk of fks) if (!indexed.has(fk.from)) problems.push(`${name}.${fk.from}`);
    }
    expect(problems).toEqual([]);
  });

  it('has no index that is a strict prefix of another index of the same table (redundant)', () => {
    const redundant: string[] = [];
    for (const name of dbTables()) {
      const lists = dbIndexes(name).map((i) => ({
        name: i.name,
        cols: indexColumns(i.name).map((c) => `${c.name ?? '?'}:${String(c.desc)}`),
        unique: i.unique === 1,
      }));
      for (const a of lists) {
        for (const b of lists) {
          if (a === b || a.unique || a.cols.length >= b.cols.length) continue;
          if (a.cols.every((c, i) => c === b.cols[i]))
            redundant.push(`${name}: ${a.name} is a prefix of ${b.name}`);
        }
      }
    }
    expect(redundant).toEqual([]);
  });
});
