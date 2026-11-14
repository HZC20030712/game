import { defineConfig } from 'vite';
import { createViteConfig } from './vite.config.ts';

// Isolated envDir prevents local .dev.vars from overriding sandbox credentials.
export default defineConfig((env) => {
  if (env.command !== 'serve' || env.mode !== 'e2e') {
    throw new Error('Payment E2E config only supports vite dev --mode e2e');
  }
  const directory = process.env.PAYMENT_E2E_ENV_DIR;
  if (!directory) {
    throw new Error('Start payment E2E through pnpm e2e:<provider>');
  }
  return createViteConfig(env, directory);
});
