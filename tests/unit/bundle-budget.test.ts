import { gzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import type { Manifest } from 'vite';
import {
  collectRouteAssets,
  measureRouteAssets,
} from '../../scripts/lib/bundle-budget';

function manifestFixture(): Manifest {
  return {
    entry: {
      file: 'entry.js',
      isEntry: true,
      imports: ['shared'],
      assets: ['global.css', 'logo.png'],
      dynamicImports: ['page?tsr-split=component', 'unrelated'],
    },
    shared: { file: 'shared.js', imports: ['entry'], css: ['global.css'] },
    layout: { file: 'layout.js', imports: ['shared'], css: ['layout.css'] },
    'page?tsr-split=component': {
      file: 'page.js',
      imports: ['shared', 'alias'],
      css: ['page.css'],
      dynamicImports: ['interaction'],
    },
    'page?tsr-split=loader': { file: 'loader.js', imports: ['shared'] },
    alias: { file: 'shared.js' },
    unrelated: { file: 'unrelated.js' },
    interaction: { file: 'interaction.js' },
  };
}

describe('route bundle budgets', () => {
  test('includes entry, parent layout, all route splits and CSS once', () => {
    expect(collectRouteAssets(manifestFixture(), ['layout', 'page'])).toEqual([
      'entry.js',
      'global.css',
      'layout.css',
      'layout.js',
      'loader.js',
      'page.css',
      'page.js',
      'shared.js',
    ]);
  });

  test('does not traverse unrelated routes or interaction-only imports', () => {
    const files = collectRouteAssets(manifestFixture(), ['page']);
    expect(files).not.toContain('unrelated.js');
    expect(files).not.toContain('interaction.js');
    expect(files).not.toContain('layout.js');
    expect(files).not.toContain('logo.png');
  });

  test('fails instead of silently passing when a route or import is missing', () => {
    expect(() => collectRouteAssets(manifestFixture(), ['missing'])).toThrow(
      'Route module missing'
    );
    const manifest = manifestFixture();
    delete manifest.shared;
    expect(() => collectRouteAssets(manifest, ['page'])).toThrow(
      'Import missing'
    );
    expect(() => collectRouteAssets({}, ['page'])).toThrow('No client entry');
  });

  test('matches source names exactly, not routes with the same prefix', () => {
    const manifest = manifestFixture();
    manifest['page-other?tsr-split=component'] = { file: 'other.js' };
    expect(collectRouteAssets(manifest, ['page'])).not.toContain('other.js');
  });

  test('sums per-file gzip sizes, separates CSS and deduplicates files', () => {
    const js = Buffer.from('const repeated = "example";'.repeat(100));
    const css = Buffer.from('body { color: red; }'.repeat(100));
    const sizes = measureRouteAssets(
      ['one.js', 'two.js', 'one.js', 'style.css'],
      (file) => (file.endsWith('.css') ? css : js)
    );
    expect(sizes).toEqual({
      jsGzipBytes: gzipSync(js, { level: 9 }).length * 2,
      cssGzipBytes: gzipSync(css, { level: 9 }).length,
    });
    expect(sizes.jsGzipBytes).toBeGreaterThan(
      gzipSync(Buffer.concat([js, js]), { level: 9 }).length
    );
  });
});
