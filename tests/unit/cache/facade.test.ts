import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  binding: { get: vi.fn(), put: vi.fn(), delete: vi.fn(), list: vi.fn() },
  cache: { enable: true, provider: 'kv' },
  warn: vi.fn(),
}));
vi.mock('cloudflare:workers', () => ({ env: { CACHE: mocks.binding } }));
vi.mock('@/config/website', () => ({ websiteConfig: { cache: mocks.cache } }));
vi.mock('@/lib/observability', () => ({
  logOperationalEvent: { warn: mocks.warn },
}));

beforeEach(() => {
  vi.resetModules();
  mocks.cache.enable = true;
  mocks.binding.get.mockResolvedValue(null);
});

describe('cache facade with the KV provider', () => {
  it.each([false, 0, '', [], {}])('treats %j as a cache hit', async (value) => {
    const { getOrSetCache } = await import('@/cache');
    mocks.binding.get.mockResolvedValue(value);
    const fetcher = vi.fn();
    await expect(
      getOrSetCache({ key: 'key', ttlSeconds: 60, fetcher })
    ).resolves.toEqual(value);
    expect(fetcher).not.toHaveBeenCalled();
    expect(mocks.binding.put).not.toHaveBeenCalled();
  });

  it('fetches and stores a miss', async () => {
    const { getOrSetCache } = await import('@/cache');
    const fetcher = vi.fn().mockResolvedValue({ fresh: true });
    await expect(
      getOrSetCache({ key: 'key', ttlSeconds: 90, fetcher })
    ).resolves.toEqual({ fresh: true });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(mocks.binding.put).toHaveBeenCalledWith('key', '{"fresh":true}', {
      expirationTtl: 90,
    });
  });

  it('returns fresh data even when both cache reads and writes fail', async () => {
    const { getOrSetCache } = await import('@/cache');
    mocks.binding.get.mockRejectedValue(new Error('read unavailable'));
    mocks.binding.put.mockRejectedValue(new Error('write unavailable'));
    await expect(
      getOrSetCache({
        key: 'key',
        ttlSeconds: 60,
        fetcher: async () => 'fresh',
      })
    ).resolves.toBe('fresh');
    expect(mocks.warn).toHaveBeenCalledTimes(2);
  });

  it('propagates fetcher errors without caching a failure', async () => {
    const { getOrSetCache } = await import('@/cache');
    await expect(
      getOrSetCache({
        key: 'key',
        ttlSeconds: 60,
        fetcher: async () => {
          throw new Error('origin unavailable');
        },
      })
    ).rejects.toThrow('origin unavailable');
    expect(mocks.binding.put).not.toHaveBeenCalled();
  });

  it('bypasses KV when caching is disabled', async () => {
    mocks.cache.enable = false;
    const { getOrSetCache, deleteCache, deleteCacheByPrefix } = await import(
      '@/cache'
    );
    await expect(
      getOrSetCache({
        key: 'key',
        ttlSeconds: 60,
        fetcher: async () => 'fresh',
      })
    ).resolves.toBe('fresh');
    await deleteCache('key');
    await deleteCacheByPrefix('group/');
    for (const operation of Object.values(mocks.binding))
      expect(operation).not.toHaveBeenCalled();
  });

  it('makes invalidation failures best effort', async () => {
    const { deleteCache, deleteCacheByPrefix } = await import('@/cache');
    mocks.binding.delete.mockRejectedValue(new Error('delete unavailable'));
    mocks.binding.list.mockRejectedValue(new Error('list unavailable'));
    await expect(deleteCache('key')).resolves.toBeUndefined();
    await expect(deleteCacheByPrefix('group/')).resolves.toBeUndefined();
    expect(mocks.warn).toHaveBeenCalledTimes(2);
  });
});
