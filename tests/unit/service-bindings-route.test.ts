import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cacheConstructor: vi.fn(),
  storageConstructor: vi.fn(),
  setJson: vi.fn(),
  cacheDelete: vi.fn(),
  bucketDelete: vi.fn(),
  bucketPut: vi.fn(),
}));
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => options,
}));
vi.mock('cloudflare:workers', () => ({
  env: {
    CACHE: { delete: mocks.cacheDelete },
    BUCKET: { delete: mocks.bucketDelete, put: mocks.bucketPut },
  },
}));
vi.mock('@/config/website', () => ({ websiteConfig: { storage: {} } }));
vi.mock('@/cache/provider/kv', () => ({
  KvCacheProvider: class {
    constructor() {
      mocks.cacheConstructor();
    }
    setJson = mocks.setJson;
  },
}));
vi.mock('@/storage/provider/r2', () => ({
  R2Provider: class {
    constructor() {
      mocks.storageConstructor();
    }
  },
}));

import { Route } from '@/routes/api/e2e/services';
const handler = (
  Route as unknown as {
    server: {
      handlers: { POST: (input: { request: Request }) => Promise<Response> };
    };
  }
).server.handlers.POST;

beforeEach(() => {
  vi.stubEnv('DEV', true);
  vi.stubEnv('MODE', 'e2e');
});
afterEach(() => vi.unstubAllEnvs());

function invoke(secret = 'local-e2e-secret') {
  return handler({
    request: new Request('http://localhost/api/e2e/services', {
      method: 'POST',
      headers: secret ? { 'x-e2e-secret': secret } : {},
    }),
  });
}

describe('local service probe access boundary', () => {
  it.each([
    [false, 'production', 'local-e2e-secret'],
    [false, 'e2e', 'local-e2e-secret'],
    [true, 'development', 'local-e2e-secret'],
    [true, 'production', 'local-e2e-secret'],
    [true, 'e2e', ''],
    [true, 'e2e', 'incorrect'],
  ] as const)('returns 404 without binding access (DEV=%s MODE=%s secret=%s)', async (dev, mode, secret) => {
    vi.stubEnv('DEV', dev);
    vi.stubEnv('MODE', mode);
    const response = await invoke(secret);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Not Found' });
    for (const operation of Object.values(mocks))
      expect(operation).not.toHaveBeenCalled();
  });

  it('cleans every planned object if scenario setup fails', async () => {
    mocks.setJson.mockRejectedValue(new Error('KV unavailable'));
    await expect(invoke()).rejects.toThrow('KV unavailable');
    expect(mocks.cacheDelete).toHaveBeenCalledTimes(3);
    expect(mocks.bucketDelete).toHaveBeenCalledTimes(5);
    expect(mocks.bucketPut).not.toHaveBeenCalled();
    const firstKey = mocks.cacheDelete.mock.calls[0]![0] as string;
    expect(firstKey).toMatch(/^e2e-service-[0-9a-f-]+\/group\/a$/);
    const namespace = firstKey.split('/')[0]!;
    expect(mocks.cacheDelete.mock.calls.map(([key]) => key)).toEqual([
      `${namespace}/group/a`,
      `${namespace}/group/b`,
      `${namespace}/keep`,
    ]);
    expect(mocks.bucketDelete.mock.calls.map(([key]) => key)).toEqual(
      Array.from(
        { length: 5 },
        (_, index) => `userfiles/${namespace}/${index}.txt`
      )
    );
  });
});
