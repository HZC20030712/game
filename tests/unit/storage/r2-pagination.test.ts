import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('cloudflare:workers', () => ({ env: { BUCKET: mocks } }));
vi.mock('@/config/website', () => ({
  websiteConfig: { storage: { userFilesFolder: 'files' } },
}));

import { R2Provider } from '@/storage/provider/r2';

describe('R2 provider pagination', () => {
  const objects = Array.from({ length: 7 }, (_, index) => ({
    key: `files/owner/${index}.txt`,
    size: index + 1,
    uploaded: new Date('2026-01-01T00:00:00Z'),
  }));

  beforeEach(() => {
    // R2 cursors resume after every object returned by the binding, including
    // any object a caller subsequently discards from the page.
    mocks.list.mockImplementation(async ({ prefix, limit, cursor }) => {
      const matching = objects.filter((object) =>
        object.key.startsWith(prefix)
      );
      const start = cursor ? Number(cursor) : 0;
      const end = Math.min(start + limit, matching.length);
      return {
        objects: matching.slice(start, end),
        truncated: end < matching.length,
        cursor: end < matching.length ? String(end) : undefined,
      };
    });
  });

  it('visits every object exactly once across continuation cursors', async () => {
    const provider = new R2Provider();
    const seen = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await provider.listUserFiles('owner', {
        limit: 2,
        cursor,
      });
      seen.push(...result.objects);
      if (!result.hasMore) {
        expect(result.nextCursor).toBeUndefined();
        break;
      }
      expect(result.nextCursor).toBeDefined();
      cursor = result.nextCursor;
    }
    expect(seen).toEqual(objects);
  });

  it('honors the requested size even when one extra object would end the list', async () => {
    const result = await new R2Provider().listUserFiles('owner', { limit: 6 });
    expect(result.objects).toHaveLength(6);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBeDefined();
  });

  it('isolates user prefixes and handles an empty listing', async () => {
    await expect(new R2Provider().listUserFiles('other')).resolves.toEqual({
      objects: [],
      hasMore: false,
      nextCursor: undefined,
    });
    expect(mocks.list).toHaveBeenCalledWith({
      prefix: 'files/other/',
      limit: 50,
      cursor: undefined,
    });
  });

  it('caps the binding request to 100 objects', async () => {
    await new R2Provider().listUserFiles('owner', { limit: 1000 });
    expect(mocks.list.mock.calls[0]?.[0].limit).toBe(100);
  });
});
