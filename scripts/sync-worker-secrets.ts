import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { runCf } from './cf-cli';
import { getWorkerName } from './cloudflare-config';

const directory = mkdtempSync(join(tmpdir(), 'cf-secrets-'));
try {
  const values = parseEnv(readFileSync('.env.production', 'utf8'));
  const secrets = Object.fromEntries(
    Object.entries(values).map(([name, text]) => [
      name,
      { type: 'secret_text', text },
    ])
  );
  const file = join(directory, 'secrets.json');
  writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
  runCf([
    'workers',
    'secrets',
    'bulk',
    '--worker',
    getWorkerName(),
    '--secrets',
    `@${file}`,
  ]);
  console.log(`Synced ${Object.keys(values).length} Worker secrets.`);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
