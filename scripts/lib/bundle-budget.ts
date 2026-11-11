import { gzipSync } from 'node:zlib';
import type { Manifest } from 'vite';

/** Collect the client entry, selected route splits and their static imports. */
export function collectRouteAssets(manifest: Manifest, sources: string[]) {
  const entries = Object.keys(manifest).filter((key) => manifest[key].isEntry);
  if (entries.length === 0) {
    throw new Error('No client entry found in the build manifest');
  }

  const roots = [...entries];
  for (const source of sources) {
    const matches = Object.keys(manifest).filter(
      (key) => key.split('?')[0] === source
    );
    if (matches.length === 0) {
      throw new Error(`Route module missing from build manifest: ${source}`);
    }
    roots.push(...matches);
  }

  const visited = new Set<string>();
  const files = new Set<string>();
  const visit = (key: string) => {
    if (visited.has(key)) return;
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Import missing from build manifest: ${key}`);
    visited.add(key);
    for (const file of [
      chunk.file,
      ...(chunk.css ?? []),
      ...(chunk.assets ?? []),
    ]) {
      if (/\.(?:m?js|css)$/.test(file)) files.add(file);
    }
    // Other dynamic imports may be unrelated routes or interaction-only code.
    for (const dependency of chunk.imports ?? []) visit(dependency);
  };
  for (const root of roots) visit(root);
  return [...files].sort();
}

export function measureRouteAssets(
  files: string[],
  readAsset: (file: string) => Uint8Array
) {
  const sizes = { jsGzipBytes: 0, cssGzipBytes: 0 };
  for (const file of new Set(files)) {
    // Compress each response separately; concatenating chunks understates cost.
    const bytes = gzipSync(readAsset(file), { level: 9 }).byteLength;
    if (file.endsWith('.css')) sizes.cssGzipBytes += bytes;
    else sizes.jsGzipBytes += bytes;
  }
  return sizes;
}
