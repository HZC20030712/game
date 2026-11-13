import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stdin as input, stdout as output } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';
import { loadEnv } from 'vite';
import { runCf, queryD1 } from './cf-cli';
import { getD1Database, LOCAL_STATE_PATH } from './cloudflare-config';
import { exportD1 } from './export-d1';

type D1Object = {
  sql?: string;
  type: 'index' | 'table' | 'trigger' | 'view';
  name: string;
};

type Options = {
  assumeYes: boolean;
  database?: string;
  env?: string;
  envFiles: string[];
  help: boolean;
  keepDump: boolean;
  persistTo?: string;
  verbose: boolean;
};

type TargetDatabase = {
  binding?: string;
  id: string;
  name: string;
};

function parseArgs(argv: string[]): Options {
  const options: Options = {
    assumeYes: false,
    envFiles: [],
    help: false,
    keepDump: false,
    verbose: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--') {
      continue;
    }

    if (arg === '--yes' || arg === '-y') {
      options.assumeYes = true;
      continue;
    }

    if (arg === '--keep-dump') {
      options.keepDump = true;
      continue;
    }

    if (arg === '--verbose') {
      options.verbose = true;
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    if (arg === '--database' || arg === '--db' || arg === '--binding') {
      options.database = readArgValue(argv, index, arg);
      index += 1;
      continue;
    }

    if (arg === '--mode' || arg === '--env' || arg === '-e') {
      options.env = readArgValue(argv, index, arg);
      index += 1;
      continue;
    }

    if (arg === '--env-file') {
      options.envFiles.push(readArgValue(argv, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--persist-to') {
      options.persistTo = readArgValue(argv, index, arg);
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

function readArgValue(argv: string[], index: number, arg: string) {
  const value = argv[index + 1];

  if (!value || value.startsWith('-')) {
    throw new Error(`${arg} requires a value.`);
  }

  return value;
}

function printHelp() {
  console.log(`Usage: pnpm db:sync:local -- --yes
Options:
  --database, --db, --binding <value>  Configured D1 name, binding or ID.
  --mode <name>                      Environment file mode (default: development).
  --env-file <path>                  Additional credential file; repeatable.
  --persist-to <path>                Local state directory (default: .cloudflare/state).
  --keep-dump                        Keep the downloaded SQL dump.
  --verbose                          Print progress.
  --yes, -y                          Confirm destructive local overwrite.

D1 export uses the official Export API until CF provides an export command.
It requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.
`);
}

function quoteIdentifier(identifier: string) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function resolveTargetDatabase(options: Options): TargetDatabase {
  const database = getD1Database();
  if (
    options.database &&
    !['DB', database.id, database.name].includes(options.database)
  ) {
    // Explicit IDs permit an isolated test database without editing project config.
    if (!/^[0-9a-f-]{36}$/i.test(options.database)) {
      throw new Error(
        'Use DB, the configured database name, or a database UUID.'
      );
    }
    return { id: options.database, name: options.database };
  }
  return { ...database, binding: 'DB' };
}

async function confirmSync(database: TargetDatabase, options: Options) {
  if (options.assumeYes) {
    return;
  }

  const label = database.binding
    ? `${database.name} (${database.binding})`
    : database.name;

  console.log(
    [
      `This will overwrite the local D1 database "${label}".`,
      'Remote production data may include private customer data.',
      `Type "${database.name}" to continue.`,
    ].join('\n')
  );

  const rl = createInterface({ input, output });
  const answer = await rl.question('Confirm database name: ');
  rl.close();

  if (answer !== database.name) {
    console.log('Aborted.');
    process.exit(0);
  }
}

function getLocalObjects(databaseId: string, options: Options) {
  return queryD1(
    databaseId,
    [
      'SELECT type, name, sql FROM sqlite_schema',
      "WHERE type IN ('index', 'table', 'trigger', 'view')",
      "AND name NOT LIKE 'sqlite_%' AND name != '_cf_METADATA'",
      'ORDER BY name',
    ].join(' '),
    'local',
    options.persistTo ?? LOCAL_STATE_PATH
  ) as D1Object[];
}

/**
 * Local D1 rejects SQL longer than ~100 KB in one request, so a dump is sent
 * as a batch of individual statements. A batch runs in one transaction: a
 * failure rolls back the whole import, and deferred foreign keys allow rows
 * in any table order.
 */
export function buildImportBatch(sql: string) {
  return [
    { sql: 'PRAGMA defer_foreign_keys = TRUE;' },
    ...splitSqlStatements(sql)
      .filter((statement) => !/^PRAGMA\s+foreign_keys\b/i.test(statement))
      .map((statement) => ({ sql: statement })),
  ];
}

function importSql(databaseId: string, sqlPath: string, options: Options) {
  const batchPath = `${sqlPath}.batch.json`;
  fs.writeFileSync(
    batchPath,
    JSON.stringify(buildImportBatch(fs.readFileSync(sqlPath, 'utf8'))),
    { mode: 0o600 }
  );
  runCf([
    'd1',
    'raw',
    databaseId,
    '--batch',
    `@${batchPath}`,
    '--local',
    '--persist-to',
    options.persistTo ?? LOCAL_STATE_PATH,
  ]);
}

function writeResetSql(filePath: string, objects: D1Object[]) {
  const orderedObjects = orderObjectsForDrop(objects);
  const statements = [
    'PRAGMA foreign_keys = OFF;',
    ...orderedObjects.map((object) => {
      return `DROP ${object.type.toUpperCase()} IF EXISTS ${quoteIdentifier(
        object.name
      )};`;
    }),
    'PRAGMA foreign_keys = ON;',
  ];

  fs.writeFileSync(filePath, `${statements.join('\n')}\n`, { mode: 0o600 });
}

function orderObjectsForDrop(objects: D1Object[]) {
  const views = objects
    .filter((object) => object.type === 'view')
    .sort(compareByName);
  const triggers = objects
    .filter((object) => object.type === 'trigger')
    .sort(compareByName);
  const indexes = objects
    .filter((object) => object.type === 'index')
    .sort(compareByName);
  const tables = orderTablesForDrop(
    objects.filter((object) => object.type === 'table')
  );

  return [...views, ...triggers, ...indexes, ...tables];
}

function compareByName(left: D1Object, right: D1Object) {
  return left.name.localeCompare(right.name);
}

function orderTablesForDrop(tables: D1Object[]) {
  const tableByName = new Map(tables.map((table) => [table.name, table]));
  const dependentsByTable = new Map<string, Set<string>>();

  for (const table of tables) {
    const references = getReferencedTables(table.sql ?? '');

    for (const referencedTable of references) {
      if (!tableByName.has(referencedTable)) {
        continue;
      }

      const dependents = dependentsByTable.get(referencedTable) ?? new Set();
      dependents.add(table.name);
      dependentsByTable.set(referencedTable, dependents);
    }
  }

  const ordered: D1Object[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function visit(tableName: string) {
    if (visited.has(tableName)) {
      return;
    }

    if (visiting.has(tableName)) {
      return;
    }

    visiting.add(tableName);

    for (const dependent of dependentsByTable.get(tableName) ?? []) {
      visit(dependent);
    }

    visiting.delete(tableName);
    visited.add(tableName);

    const table = tableByName.get(tableName);
    if (table) {
      ordered.push(table);
    }
  }

  for (const table of [...tables].sort(compareByName)) {
    visit(table.name);
  }

  return ordered;
}

function getReferencedTables(sql: string) {
  const references = new Set<string>();
  const referencePattern =
    /REFERENCES\s+(?:`([^`]+)`|"([^"]+)"|\[([^\]]+)\]|([^\s(,]+))/gi;

  for (const match of sql.matchAll(referencePattern)) {
    const tableName = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (tableName) {
      references.add(tableName);
    }
  }

  return references;
}

export function splitSqlStatements(sql: string) {
  const statements: string[] = [];
  let current = '';
  let quote: '"' | "'" | '`' | ']' | undefined;

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];

    if (quote) {
      current += char;
      if (quote === ']' && char === ']') {
        quote = undefined;
      } else if (char === quote) {
        if (next === quote) {
          current += next;
          index += 1;
        } else {
          quote = undefined;
        }
      }
      continue;
    }

    // Comments are dropped so their quotes or semicolons cannot split SQL.
    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', index);
      index = end === -1 ? sql.length : end - 1;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', index + 2);
      index = end === -1 ? sql.length : end + 1;
      continue;
    }

    current += char;

    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }

    if (char === '[') {
      quote = ']';
      continue;
    }

    if (char === ';') {
      const statement = current.trim();
      // Trigger bodies contain semicolons; the statement ends after END.
      if (
        /^CREATE\s+(TEMP(ORARY)?\s+)?TRIGGER\b/i.test(statement) &&
        !/\bEND\s*;$/i.test(statement)
      ) {
        continue;
      }
      if (statement !== ';') {
        statements.push(statement);
      }
      current = '';
    }
  }

  const remaining = current.trim();
  if (remaining) {
    statements.push(remaining.endsWith(';') ? remaining : `${remaining};`);
  }

  return statements;
}

export function buildLocalImportSql(dumpSql: string) {
  const pragmas: string[] = [];
  const tableDefinitions: string[] = [];
  const dataStatements: string[] = [];
  const afterDataStatements: string[] = [];
  const otherStatements: string[] = [];

  for (const statement of splitSqlStatements(dumpSql)) {
    const normalized = statement.trimStart().replace(/\s+/g, ' ').toUpperCase();

    if (normalized.startsWith('PRAGMA ')) {
      pragmas.push(statement);
    } else if (normalized.startsWith('CREATE TABLE ')) {
      tableDefinitions.push(statement);
    } else if (normalized.startsWith('INSERT INTO ')) {
      dataStatements.push(statement);
    } else if (normalized.startsWith('CREATE ')) {
      afterDataStatements.push(statement);
    } else {
      otherStatements.push(statement);
    }
  }

  return [
    'PRAGMA foreign_keys = OFF;',
    ...pragmas,
    ...tableDefinitions,
    ...otherStatements,
    ...dataStatements,
    ...afterDataStatements,
    'PRAGMA foreign_keys = ON;',
  ].join('\n');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }

  const database = resolveTargetDatabase(options);
  await confirmSync(database, options);

  const workingDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `${database.name}-d1-sync-`)
  );
  const dumpPath = path.join(workingDir, 'remote.sql');
  const importPath = path.join(workingDir, 'import-local.sql');
  const resetPath = path.join(workingDir, 'reset-local.sql');

  try {
    console.log(`Exporting remote D1 database "${database.name}"...`);
    const env = loadEnv(options.env ?? 'development', process.cwd(), '');
    for (const file of options.envFiles)
      Object.assign(env, parseEnv(fs.readFileSync(file, 'utf8')));
    Object.assign(env, process.env);
    await exportD1(database.id, dumpPath, env);

    fs.writeFileSync(
      importPath,
      buildLocalImportSql(fs.readFileSync(dumpPath, 'utf8')),
      { mode: 0o600 }
    );

    console.log(`Resetting local D1 database "${database.name}"...`);
    const localObjects = getLocalObjects(database.id, options);
    writeResetSql(resetPath, localObjects);
    importSql(database.id, resetPath, options);
    console.log('Importing remote dump into local D1...');
    importSql(database.id, importPath, options);

    console.log('Local D1 is now synced from remote.');
  } finally {
    if (options.keepDump) {
      console.log(`Kept SQL dump at ${dumpPath}`);
    } else {
      fs.rmSync(workingDir, { force: true, recursive: true });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exit(1);
  });
