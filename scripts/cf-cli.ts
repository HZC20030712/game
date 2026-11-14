import { spawnSync } from 'node:child_process';
import { LOCAL_STATE_PATH } from './cloudflare-config';

export function runCf(args: string[]): unknown {
  const result = spawnSync('cf', args, {
    encoding: 'utf8',
    shell: false,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120_000,
    env: { ...process.env, CF_SEND_TELEMETRY: 'false' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || 'CF command failed');
  }
  return JSON.parse(result.stdout);
}

/** cf d1 raw uses columns/rows for both local and remote queries. */
export function parseD1Rows(payload: unknown): Record<string, unknown>[] {
  if (!Array.isArray(payload)) throw new Error('CF returned invalid D1 output');
  return payload.flatMap((statement) => {
    if (statement.success !== true) {
      throw new Error(statement.error ?? 'D1 query failed');
    }
    const { columns, rows } = statement.results ?? {};
    if (
      !Array.isArray(columns) ||
      !columns.every((column) => typeof column === 'string') ||
      !Array.isArray(rows)
    ) {
      throw new Error('CF returned invalid D1 results');
    }
    return rows.map((row: unknown[]) => {
      if (!Array.isArray(row) || row.length !== columns.length) {
        throw new Error('CF returned an invalid D1 row');
      }
      return Object.fromEntries(columns.map((key, index) => [key, row[index]]));
    });
  });
}

export function queryD1(
  id: string,
  sql: string,
  target: 'local' | 'remote',
  persistTo = process.env.E2E_PERSIST_PATH ?? LOCAL_STATE_PATH
) {
  return parseD1Rows(
    runCf([
      'd1',
      'raw',
      id,
      '--sql',
      sql,
      ...(target === 'local' ? ['--local', '--persist-to', persistTo] : []),
    ])
  );
}
