import { bindings, defineConfig } from 'cf/config';

// Optional integrations are uploaded as secrets, and injected locally only when set.
export const OPTIONAL_WORKER_ENV_KEYS = [
  'BETTER_AUTH_TRUSTED_ORIGINS',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_EXTENSION_CLIENT_ID',
  'RESEND_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'BEEHIIV_API_KEY',
  'BEEHIIV_PUBLICATION_ID',
  'MAILCHEAP_API_KEY',
  'MAILCHEAP_NEWSLETTER_ID',
  'DISCORD_WEBHOOK_URL',
  'FEISHU_WEBHOOK_URL',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'CREEM_DEBUG',
  'CREEM_API_KEY',
  'CREEM_WEBHOOK_SECRET',
  'WAFFO_DEBUG',
  'WAFFO_MERCHANT_ID',
  'WAFFO_PRIVATE_KEY',
  'FAL_KEY',
] as const;

export default defineConfig({
  worker: {
    name: 'mkfast-template',
    compatibilityDate: '2025-09-02',
    compatibilityFlags: [
      'nodejs_compat',
      'nodejs_compat_populate_process_env',
      'global_fetch_strictly_public',
    ],
    entrypoint: './src/server.ts',
    logpush: true,
    observability: {
      logs: {
        enabled: true,
        invocationLogs: true,
      },
      traces: {
        enabled: true,
        persist: true,
        headSamplingRate: 1,
      },
    },
    domains: ['demo.tanstarter.dev'],
    env: {
      VITE_BASE_URL: bindings.secret(),
      BETTER_AUTH_SECRET: bindings.secret(),

      DB: bindings.d1({
        name: 'mkfast-template',
        id: 'dc34f04a-3445-4b5c-bf61-c4ec2328e239',
      }),
      CACHE: bindings.kv({
        id: 'd3433bea8e7549da914f1f76dc73573c',
      }),
      BUCKET: bindings.r2({
        name: 'mkfast-template',
      }),
    },
  },
});
