import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Manifest } from 'vite';
import { z } from 'zod';
import { BUILD_ASSETS_PATH } from './cloudflare-config';
import { collectRouteAssets, measureRouteAssets } from './lib/bundle-budget';

const root = fileURLToPath(new URL('../', import.meta.url));
const clientDir = resolve(root, BUILD_ASSETS_PATH);
const reportPath = resolve(root, '.output/analyze/route-budgets.json');
const configPath = resolve(root, process.argv[2] ?? 'bundle-budget.json');
const configSchema = z.object({
  maxCssGzipKiB: z.number().positive(),
  routes: z
    .array(
      z.object({
        path: z.string().min(1),
        // Include the page and any split parent layouts.
        sources: z.array(z.string().min(1)).min(1),
        maxJsGzipKiB: z.number().positive(),
      })
    )
    .min(1),
});

try {
  const config = configSchema.parse(
    JSON.parse(readFileSync(configPath, 'utf8'))
  );
  const manifest: Manifest = JSON.parse(
    readFileSync(resolve(clientDir, '.vite/manifest.json'), 'utf8')
  );
  const results = config.routes.map((route) => {
    const files = collectRouteAssets(manifest, route.sources);
    const sizes = measureRouteAssets(files, (file) =>
      readFileSync(resolve(clientDir, file))
    );
    const passed =
      sizes.jsGzipBytes <= route.maxJsGzipKiB * 1024 &&
      sizes.cssGzipBytes <= config.maxCssGzipKiB * 1024;
    return {
      path: route.path,
      ...sizes,
      maxJsGzipKiB: route.maxJsGzipKiB,
      maxCssGzipKiB: config.maxCssGzipKiB,
      passed,
      files,
    };
  });

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(results, null, 2)}\n`);
  console.table(
    results.map((result) => ({
      Route: result.path,
      'JS gzip KiB': (result.jsGzipBytes / 1024).toFixed(1),
      'JS limit': result.maxJsGzipKiB,
      'CSS gzip KiB': (result.cssGzipBytes / 1024).toFixed(1),
      'CSS limit': result.maxCssGzipKiB,
      Result: result.passed ? 'PASS' : 'FAIL',
    }))
  );
  console.log('Asset details: .output/analyze/route-budgets.json');
  if (results.some((result) => !result.passed)) {
    console.error('Bundle budget exceeded. Inspect with pnpm build:analyze.');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(
    'Bundle budget check failed. Run pnpm build first.',
    error instanceof Error ? error.message : error
  );
  process.exitCode = 1;
}
