import { createHmac } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';

const database = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock('@/db', () => ({ getDb: database.getDb }));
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

test.each([
  true,
  false,
])('subscription reconciliation uses the real SDK (expanded product: %s)', async (expanded) => {
  vi.stubEnv('CREEM_DEBUG', 'true');
  vi.stubEnv('CREEM_API_KEY', 'synthetic-creem-api-key');
  vi.stubEnv('CREEM_WEBHOOK_SECRET', 'synthetic-webhook-secret');
  const timestamp = '2026-11-07T00:00:00Z';
  const product = {
    id: 'prod_current',
    mode: 'test',
    object: 'product',
    name: 'Current plan',
    description: 'Current plan',
    price: 9900,
    currency: 'USD',
    billing_type: 'recurring',
    billing_period: 'every-year',
    status: 'active',
    tax_mode: 'inclusive',
    tax_category: 'saas',
    created_at: timestamp,
    updated_at: timestamp,
  };
  const current = {
    id: 'sub_contract',
    mode: 'test',
    object: 'subscription',
    customer: 'cus_contract',
    product: expanded ? product : product.id,
    collection_method: 'charge_automatically',
    status: 'scheduled_cancel',
    created_at: timestamp,
    updated_at: timestamp,
    current_period_start_date: timestamp,
    current_period_end_date: '2027-11-07T00:00:00Z',
  };
  const transport = vi.fn(async (request: Request) => {
    const url = new URL(request.url);
    expect(url.hostname).toBe('test-api.creem.io');
    expect(request.method).toBe('GET');
    expect(request.headers.get('x-api-key')).toBe('synthetic-creem-api-key');
    if (url.pathname === '/v1/subscriptions') {
      expect(url.searchParams.get('subscription_id')).toBe('sub_contract');
      return Response.json(current);
    }
    expect(url.pathname).toBe('/v1/products');
    expect(url.searchParams.get('product_id')).toBe(product.id);
    return Response.json(product);
  });
  vi.stubGlobal('fetch', transport);
  const set = vi.fn(() => ({
    where: () => ({ returning: async () => [{ id: 'payment_contract' }] }),
  }));
  database.getDb.mockReturnValue({
    select: () => ({
      from: () => ({
        where: async () => [
          {
            id: 'payment_contract',
            status: 'active',
            paid: true,
            updatedAt: new Date(0),
          },
        ],
      }),
    }),
    update: () => ({ set }),
  });
  const payload = JSON.stringify({
    id: 'evt_old',
    eventType: 'subscription.paid',
    created_at: 1,
    object: {
      ...current,
      status: 'active',
      product: { ...product, id: 'prod_old', billing_period: 'every-month' },
    },
  });
  await new CreemProvider().handleWebhookEvent(
    payload,
    createHmac('sha256', 'synthetic-webhook-secret')
      .update(payload)
      .digest('hex')
  );
  expect(transport).toHaveBeenCalledTimes(expanded ? 1 : 2);
  expect(set).toHaveBeenCalledWith(
    expect.objectContaining({
      priceId: 'prod_current',
      interval: 'year',
      status: 'active',
      cancelAtPeriodEnd: true,
      periodStart: new Date(timestamp),
      periodEnd: new Date('2027-11-07T00:00:00Z'),
    })
  );
});
