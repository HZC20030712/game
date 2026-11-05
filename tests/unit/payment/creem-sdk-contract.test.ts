import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@/db', () => ({ getDb: vi.fn() }));
vi.mock('@/notification', () => ({ sendPaymentNotification: vi.fn() }));

import { CreemProvider } from '@/payment/provider/creem';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([
  ['true', 'test-api.creem.io'],
  ['false', 'api.creem.io'],
])('Creem sandbox flag %s does not enable credential logging', async (flag, host) => {
  vi.stubEnv('CREEM_DEBUG', flag);
  vi.stubEnv('CREEM_API_KEY', 'synthetic-creem-api-key');
  vi.stubEnv('CREEM_WEBHOOK_SECRET', 'synthetic-webhook-secret');
  const logs = [
    vi.spyOn(console, 'group').mockImplementation(() => {}),
    vi.spyOn(console, 'groupEnd').mockImplementation(() => {}),
    vi.spyOn(console, 'log').mockImplementation(() => {}),
  ];
  const transport = vi.fn(async (_request: Request) =>
    Response.json({ customer_portal_link: 'https://creem.io/customer/portal' })
  );
  vi.stubGlobal('fetch', transport);

  await expect(
    new CreemProvider().createCustomerPortal({ customerId: 'cust_contract' })
  ).resolves.toEqual({ url: 'https://creem.io/customer/portal' });

  expect(transport).toHaveBeenCalledTimes(1);
  const request = transport.mock.calls[0]?.[0] as unknown as Request;
  expect(new URL(request.url).hostname).toBe(host);
  expect(request.headers.get('x-api-key')).toBe('synthetic-creem-api-key');
  expect(await request.json()).toEqual({ customer_id: 'cust_contract' });
  for (const log of logs) expect(log).not.toHaveBeenCalled();
});
