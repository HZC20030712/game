import { expect, test } from '@playwright/test';

const endpoint = '/api/e2e/services';

test('service binding probe rejects requests without the local secret', async ({
  request,
}) => {
  const attempts: Record<string, string>[] = [
    {},
    { 'x-e2e-secret': 'incorrect' },
  ];
  for (const headers of attempts) {
    const response = await request.post(endpoint, { headers });
    expect(response.status()).toBe(404);
  }
});

test('real local KV and R2 bindings preserve provider contracts and clean up', async ({
  request,
}) => {
  const response = await request.post(endpoint, {
    headers: { 'x-e2e-secret': 'local-e2e-secret' },
  });
  expect(response.status()).toBe(200);
  const result = await response.json();
  expect(result.kv).toEqual({
    cached: { nested: { enabled: false }, items: [0, '你好'] },
    invalidated: [null, null],
    retained: { retained: true },
  });
  expect(result.r2.listedKeys).toEqual(result.r2.expectedKeys);
  expect(result.r2.expectedKeys).toHaveLength(5);
  expect(new Set(result.r2.listedKeys).size).toBe(5);
  expect(result.r2.pageSizes.every((size: number) => size <= 2)).toBe(true);
  expect(result.r2.hasMore).toBe(false);
  expect(result.r2.nextCursor).toBeNull();
  expect(result.r2.contents).toBe('service object 0');
  expect(result.r2.contentType).toBe('text/plain');
  expect(result.r2.info).toEqual({ size: 16, contentType: 'text/plain' });
  expect(result.r2.deleted).toBe(true);
  expect(result.cleanedUp).toBe(true);
});
