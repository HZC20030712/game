import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, parseEnv } from 'node:util';
import { runCf } from './cf-cli';
import { getWorkerName } from './cloudflare-config';

const args = process.argv.slice(2);
// pnpm forwards the `--` separator from `pnpm sync-worker-secrets -- ...`.
if (args[0] === '--') args.shift();

const { values: options } = parseArgs({
  args,
  options: {
    // Defaults target the configured production Worker; override for tests.
    worker: { type: 'string', default: getWorkerName() },
    'env-file': { type: 'string', default: '.env.production' },
  },
});

const directory = mkdtempSync(join(tmpdir(), 'cf-secrets-'));
try {
  const values = parseEnv(readFileSync(options['env-file'], 'utf8'));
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
    options.worker,
    '--secrets',
    `@${file}`,
  ]);
  console.log(
    `Synced ${Object.keys(values).length} secrets to Worker "${options.worker}".`
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
