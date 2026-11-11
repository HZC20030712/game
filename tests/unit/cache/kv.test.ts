import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  env: {} as { CACHE?: unknown },
  get: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  list: vi.fn(),
}));
vi.mock('cloudflare:workers', () => ({ env: mocks.env }));
import { KvCacheProvider } from '@/cache/provider/kv';

beforeEach(() => {
  mocks.env.CACHE = mocks;
});

describe('KV binding contract', () => {
  it('uses JSON reads and serializes nested values on writes', async () => {
    const provider = new KvCacheProvider();
    const value = { items: [0, false, 'hello'], nested: { name: '你好' } };
    mocks.get.mockResolvedValue(value);
    await expect(provider.getJson('key')).resolves.toEqual(value);
    expect(mocks.get).toHaveBeenCalledWith('key', 'json');
    await provider.setJson('key', value, 120.9);
    expect(mocks.put).toHaveBeenCalledWith('key', JSON.stringify(value), {
      expirationTtl: 120,
    });
  });

  it.each([0, -10, 12.9, 59.99])('clamps TTL %s to KV minimum', async (ttl) => {
    await new KvCacheProvider().setJson('key', false, ttl);
    expect(mocks.put).toHaveBeenCalledWith('key', 'false', {
      expirationTtl: 60,
    });
  });

  it('continues through empty incomplete list pages and deletes only returned keys', async () => {
    mocks.list
      .mockResolvedValueOnce({
        keys: [{ name: 'group/a' }],
        list_complete: false,
        cursor: 'next',
      })
      .mockResolvedValueOnce({ keys: [], list_complete: false, cursor: 'last' })
      .mockResolvedValueOnce({
        keys: [{ name: 'group/b' }],
        list_complete: true,
      });
    await new KvCacheProvider().deleteByPrefix('group/');
    expect(mocks.list.mock.calls).toEqual([
      [{ prefix: 'group/', cursor: undefined }],
      [{ prefix: 'group/', cursor: 'next' }],
      [{ prefix: 'group/', cursor: 'last' }],
    ]);
    expect(mocks.delete.mock.calls).toEqual([['group/a'], ['group/b']]);
  });

  it('tolerates an absent optional binding', async () => {
    delete mocks.env.CACHE;
    const provider = new KvCacheProvider();
    await expect(provider.getJson('key')).resolves.toBeNull();
    await provider.setJson('key', { value: 1 }, 60);
    await provider.delete('key');
    await provider.deleteByPrefix('group/');
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('propagates binding failures to the cache facade', async () => {
    mocks.list.mockRejectedValue(new Error('KV unavailable'));
    await expect(
      new KvCacheProvider().deleteByPrefix('group/')
    ).rejects.toThrow('KV unavailable');
  });
});
