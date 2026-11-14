import { defineConfig, loadEnv, type ConfigEnv, type Plugin } from 'vite';
import { bindings } from 'cf/config';
import { OPTIONAL_WORKER_ENV_KEYS } from './cloudflare.config.ts';
import { getPaymentE2EWorkerVars } from './scripts/payment-e2e-worker.ts';
import { paymentConfigValidation } from './src/config/payment-build.ts';
import { visualizer } from 'rollup-plugin-visualizer';
import { devtools } from '@tanstack/devtools-vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import contentCollections from '@content-collections/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';

/**
 * Vite configuration
 * https://vite.dev/config/
 */
export function createViteConfig(
  { command, mode }: ConfigEnv,
  paymentEnvDir?: string
) {
  const localEnv =
    command === 'serve'
      ? paymentEnvDir
        ? getPaymentE2EWorkerVars(process.env)
        : loadEnv(mode, process.cwd(), '')
      : {};
  return defineConfig({
    ...(paymentEnvDir ? { envDir: paymentEnvDir } : {}),
    server: {
      port: 3000,
      allowedHosts: ['.trycloudflare.com', '.tanstarter.dev'],
    },
    environments: {
      client: {
        build: { manifest: true },
      },
    },
    resolve: {
      tsconfigPaths: true,
    },
    plugins: [
      paymentConfigValidation(),
      devtools({
        eventBusConfig: {
          port: 0,
        },
      }),
      tailwindcss(),
      contentCollections(),
      paraglideVitePlugin({
        project: './project.inlang',
        outdir: './src/locale/paraglide',
        strategy: ['url', 'cookie', 'baseLocale'],
        routeStrategies: [
          { match: '/api/:path(.*)?', exclude: true },
          { match: '/robots.txt', exclude: true },
          { match: '/sitemap.xml', exclude: true },
          { match: '/manifest.json', exclude: true },
        ],
        emitTsDeclarations: true,
        isServer: 'import.meta.env?.SSR === true',
      }),
      // https://tanstack.dev/start/latest/docs/framework/react/build-from-scratch
      tanstackStart({
        srcDirectory: 'src',
        start: { entry: './start.tsx' },
        server: { entry: './server.ts' },
      }),
      // react's vite plugin must come after start's vite plugin
      viteReact(),
      // https://developers.cloudflare.com/workers/vite-plugin/
      cloudflare({
        // Optional credentials become text bindings in local development only.
        config: (loadedConfig) => {
          if (command !== 'serve' || !loadedConfig.worker) return loadedConfig;
          const keys = paymentEnvDir
            ? Object.keys(localEnv)
            : [...OPTIONAL_WORKER_ENV_KEYS];
          const localBindings = Object.fromEntries(
            keys
              .filter((key) => localEnv[key] !== undefined)
              .map((key) => [key, bindings.text(localEnv[key]!)])
          );
          return {
            ...loadedConfig,
            worker: {
              ...loadedConfig.worker,
              env: { ...loadedConfig.worker.env, ...localBindings },
            },
          };
        },
        persistState: process.env.E2E_PERSIST_PATH
          ? { path: process.env.E2E_PERSIST_PATH }
          : undefined,
        viteEnvironment: {
          name: 'ssr',
        },
      }),
      process.env.ANALYZE === 'true' && {
        ...(visualizer({
          filename: '.output/analyze/client.html',
          title: 'Client bundle analysis',
          gzipSize: true,
          brotliSize: true,
          open: false,
        }) as Plugin),
        apply: 'build',
        applyToEnvironment: (environment) => environment.name === 'client',
      },
    ],
  });
}

export default defineConfig((env) => createViteConfig(env));
