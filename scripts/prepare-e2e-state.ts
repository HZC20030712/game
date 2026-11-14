import { rmSync } from 'node:fs';
import { resolve, sep } from 'node:path';

const e2eStatePath = process.env.E2E_PERSIST_PATH ?? './.cloudflare/e2e-state';
const cloudflareRoot = resolve('.cloudflare');
const resolvedStatePath = resolve(e2eStatePath);

if (!resolvedStatePath.startsWith(`${cloudflareRoot}${sep}`)) {
  throw new Error('E2E state path must stay inside .cloudflare');
}

rmSync(resolvedStatePath, { recursive: true, force: true });
