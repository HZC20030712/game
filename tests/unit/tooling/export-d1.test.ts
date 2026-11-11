import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportD1 } from '../../../scripts/export-d1';

const env = {
  CLOUDFLARE_ACCOUNT_ID: 'account',
  CLOUDFLARE_API_TOKEN: 'test-token',
};
afterEach(() => vi.unstubAllGlobals());

describe('D1 snapshot export', () => {
  it('downloads SQL without forwarding API credentials to the signed URL', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'cf-export-test-'));
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            success: true,
            result: {
              result: { signed_url: 'https://example.test/signed-export' },
            },
          })
        )
        .mockResolvedValueOnce(new Response('CREATE TABLE sample(id TEXT);'));
      vi.stubGlobal('fetch', fetchMock);
      const output = join(directory, 'dump.sql');
      await exportD1('database', output, env);
      expect(readFileSync(output, 'utf8')).toBe(
        'CREATE TABLE sample(id TEXT);'
      );
      expect(fetchMock.mock.calls[1][1]).not.toHaveProperty('headers');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it('fails before local data changes when the export request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(Response.json({ success: false }, { status: 403 }))
    );
    await expect(exportD1('database', '/unused.sql', env)).rejects.toThrow(
      'HTTP 403'
    );
  });
  it('requires explicit API credentials without including values in errors', async () => {
    await expect(exportD1('database', '/unused.sql', {})).rejects.toThrow(
      'requires CLOUDFLARE_ACCOUNT_ID'
    );
  });
});
