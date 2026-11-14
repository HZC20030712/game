import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getPaymentE2EWorkerVars,
  type PaymentE2EProvider,
} from './payment-e2e-worker';

export async function runPaymentE2E(
  provider: PaymentE2EProvider,
  runtimeEnv: NodeJS.ProcessEnv
) {
  const env = {
    ...runtimeEnv,
    PAYMENT_E2E_PROVIDER: provider,
    CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false',
    CLOUDFLARE_INCLUDE_PROCESS_ENV: 'false',
    // The test Worker listens on IPv4 while auth uses the localhost origin.
    NODE_OPTIONS: [runtimeEnv.NODE_OPTIONS, '--dns-result-order=ipv4first']
      .filter(Boolean)
      .join(' '),
    PAYMENT_E2E_ENV_DIR: '',
  };
  getPaymentE2EWorkerVars(env);
  // A separate config directory prevents the developer's .dev.vars from
  // overriding sandbox credentials. Keep resource IDs and persistence intact.
  mkdirSync('.cloudflare', { recursive: true });
  const directory = mkdtempSync(resolve('.cloudflare/payment-e2e-'));
  try {
    env.PAYMENT_E2E_ENV_DIR = directory;
    const child = spawn(
      'pnpm',
      [
        'exec',
        'playwright',
        'test',
        '--config',
        `playwright.${provider}.config.ts`,
        ...process.argv.slice(2).filter((argument) => argument !== '--'),
      ],
      { env, stdio: 'inherit' }
    );
    const interrupt = () => child.kill('SIGINT');
    const terminate = () => child.kill('SIGTERM');
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', terminate);
    try {
      return await new Promise<number>((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) =>
          resolve(code ?? (signal === 'SIGINT' ? 130 : 143))
        );
      });
    } finally {
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', terminate);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
