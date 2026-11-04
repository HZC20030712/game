import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { payment } from '@/db/app.schema';
import type { PricePlan, Subscription } from '@/payment/types';

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = {
      validator: () => builder,
      middleware: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock('@/middlewares/auth-middleware', () => ({ authApiMiddleware: {} }));
vi.mock('@/auth/account-deletion', () => ({ withUserMutation: vi.fn() }));
vi.mock('@/db', () => ({ getDb: mocks.getDb }));
vi.mock('@/payment', () => ({}));
vi.mock('@/lib/locale', () => ({ getLocale: () => 'en' }));
vi.mock('@/lib/urls', () => ({ getCanonicalUrl: vi.fn() }));
vi.mock('@/lib/price-plan', () => ({
  getAllPricePlans: () => plans,
  findPlanByPriceId: (priceId: string) =>
    plans.find((plan) =>
      plan.prices.some((price) => price.priceId === priceId)
    ),
}));

import { getCurrentPlan } from '@/api/payment';

const plans: PricePlan[] = [
  { id: 'free', isFree: true, isLifetime: false, prices: [] },
  {
    id: 'pro',
    isFree: false,
    isLifetime: false,
    prices: [
      {
        priceId: 'price_pro',
        type: 'subscription',
        amount: 10,
        currency: 'USD',
      },
    ],
  },
  {
    id: 'lifetime',
    isFree: false,
    isLifetime: true,
    prices: [
      {
        priceId: 'price_lifetime',
        type: 'one_time',
        amount: 100,
        currency: 'USD',
      },
    ],
  },
];
const client = createClient({ url: ':memory:' });
const db = drizzle(client);
const currentPlan = getCurrentPlan as unknown as (input: {
  context: { userId: string };
}) => Promise<{
  currentPlan: PricePlan | null;
  subscription: Subscription | null;
  billingSubscription: Subscription | null;
}>;

async function seed(overrides: Partial<typeof payment.$inferInsert> = {}) {
  await db.insert(payment).values({
    id: crypto.randomUUID(),
    userId: 'user_a',
    customerId: 'cus_a',
    priceId: 'price_pro',
    subscriptionId: 'sub_a',
    type: 'subscription',
    scene: 'subscription',
    status: 'active',
    paid: true,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...overrides,
  });
}
const read = () => currentPlan({ context: { userId: 'user_a' } });

describe('billing subscriptions and paid entitlements', () => {
  beforeEach(async () => {
    mocks.getDb.mockReturnValue(db);
    await client.executeMultiple(`
      DROP TABLE IF EXISTS payment;
      CREATE TABLE payment (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, customer_id TEXT NOT NULL,
        price_id TEXT NOT NULL, subscription_id TEXT, session_id TEXT, invoice_id TEXT,
        type TEXT NOT NULL, scene TEXT, status TEXT NOT NULL, paid INTEGER NOT NULL,
        interval TEXT, period_start INTEGER, period_end INTEGER, cancel_at_period_end INTEGER,
        trial_start INTEGER, trial_end INTEGER, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  });
  afterAll(() => client.close());

  test.each([
    ['past_due', true],
    ['past_due', false],
    ['unpaid', true],
    ['unpaid', false],
  ] as const)('%s (paid=%s) stays manageable without paid access', async (status, paid) => {
    await seed({ status, paid });
    const result = await read();
    expect(result.currentPlan?.id).toBe('free');
    expect(result.subscription).toBeNull();
    expect(result.billingSubscription).toMatchObject({
      priceId: 'price_pro',
      customerId: 'cus_a',
      status,
    });
  });

  test.each([
    'active',
    'trialing',
  ] as const)('%s retains paid access and billing management', async (status) => {
    await seed({ status });
    const result = await read();
    expect(result.currentPlan?.id).toBe('pro');
    expect(result.subscription?.status).toBe(status);
    expect(result.billingSubscription).toEqual(result.subscription);
  });

  test.each([
    'active',
    'trialing',
  ] as const)('unpaid initial %s does not grant access', async (status) => {
    await seed({ status, paid: false });
    expect(await read()).toEqual({
      currentPlan: plans[0],
      subscription: null,
      billingSubscription: null,
    });
  });

  test.each([
    'canceled',
    'incomplete',
    'incomplete_expired',
    'paused',
  ] as const)('does not expose %s as a recovery subscription', async (status) => {
    await seed({ status });
    expect((await read()).billingSubscription).toBeNull();
  });

  test('keeps completed lifetime access while retaining an overdue subscription', async () => {
    await seed({ status: 'past_due' });
    await seed({
      type: 'one_time',
      scene: 'lifetime',
      priceId: 'price_lifetime',
      status: 'completed',
      createdAt: new Date('2026-02-01'),
    });
    const result = await read();
    expect(result.currentPlan?.id).toBe('lifetime');
    expect(result.subscription).toBeNull();
    expect(result.billingSubscription?.status).toBe('past_due');
  });

  test('does not expose another account subscription or treat one-time debt as recurring', async () => {
    await seed({ userId: 'user_b', customerId: 'cus_b', status: 'unpaid' });
    await seed({ type: 'one_time', scene: 'lifetime', status: 'past_due' });
    expect(await read()).toEqual({
      currentPlan: plans[0],
      subscription: null,
      billingSubscription: null,
    });
  });

  test('selects the latest manageable subscription while retaining active entitlements', async () => {
    await seed({ id: 'old_active' });
    await seed({
      id: 'latest_unpaid',
      status: 'unpaid',
      createdAt: new Date('2026-02-01'),
    });
    const result = await read();
    expect(result.currentPlan?.id).toBe('pro');
    expect(result.subscription?.id).toBe('old_active');
    expect(result.billingSubscription?.id).toBe('latest_unpaid');
  });

  test('keeps recovery available for a price removed from configuration', async () => {
    await seed({ priceId: 'retired_price', status: 'unpaid' });
    expect((await read()).billingSubscription?.priceId).toBe('retired_price');
  });
});
