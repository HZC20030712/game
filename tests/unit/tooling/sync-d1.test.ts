import { describe, expect, it } from 'vitest';
import {
  buildImportBatch,
  buildLocalImportSql,
  splitSqlStatements,
} from '../../../scripts/sync-d1-remote-to-local';

describe('D1 dump statement splitting', () => {
  it('keeps semicolons, comment markers, and doubled quotes inside strings', () => {
    expect(
      splitSqlStatements(
        "INSERT INTO t VALUES ('a;b -- c', 'O''Brien');\nINSERT INTO t VALUES (\"x;y\");"
      )
    ).toEqual([
      "INSERT INTO t VALUES ('a;b -- c', 'O''Brien');",
      'INSERT INTO t VALUES ("x;y");',
    ]);
  });

  it('keeps a trigger body with internal semicolons as one statement', () => {
    expect(
      splitSqlStatements(
        'CREATE TRIGGER t_ai AFTER INSERT ON t BEGIN INSERT INTO a VALUES (1); INSERT INTO a VALUES (2); END;\nSELECT 1;'
      )
    ).toEqual([
      'CREATE TRIGGER t_ai AFTER INSERT ON t BEGIN INSERT INTO a VALUES (1); INSERT INTO a VALUES (2); END;',
      'SELECT 1;',
    ]);
  });

  it('drops SQL comments so their quotes and semicolons cannot split statements', () => {
    expect(
      splitSqlStatements(
        "-- it's a comment; really\nSELECT 1; /* don't; split */ SELECT 2;"
      )
    ).toEqual(['SELECT 1;', 'SELECT 2;']);
  });
});

describe('local D1 import batch', () => {
  it('sends each statement separately under deferred foreign keys', () => {
    const dump = [
      'PRAGMA defer_foreign_keys=TRUE;',
      'CREATE TABLE `user` (`id` text PRIMARY KEY);',
      "INSERT INTO \"account\" VALUES('a1','u1');",
      'INSERT INTO "user" VALUES(\'u1\');',
    ].join('\n');
    const batch = buildImportBatch(buildLocalImportSql(dump));

    expect(batch[0]).toEqual({ sql: 'PRAGMA defer_foreign_keys = TRUE;' });
    expect(batch.map(({ sql }) => sql)).toContain(
      "INSERT INTO \"account\" VALUES('a1','u1');"
    );
    // foreign_keys cannot change inside the batch transaction.
    expect(batch.some(({ sql }) => /PRAGMA\s+foreign_keys\b/i.test(sql))).toBe(
      false
    );
  });

  it('keeps every statement below the local SQL length limit for a large dump', () => {
    const rows = Array.from(
      { length: 2000 },
      (_, index) => `INSERT INTO "user" VALUES('user-${index}');`
    );
    const sql = rows.join('\n');
    const batch = buildImportBatch(sql);

    expect(sql.length).toBeGreaterThan(50_000);
    expect(batch).toHaveLength(rows.length + 1);
    expect(Math.max(...batch.map(({ sql }) => sql.length))).toBeLessThan(100);
  });
});
