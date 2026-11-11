import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest';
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
const NOW = new Date('2026-03-01T12:00:00.000Z');
const PAST = new Date(NOW.getTime() - 1);
const FUTURE = new Date(NOW.getTime() + 1);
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
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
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
  afterEach(() => vi.useRealTimers());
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

  test('expired subscriptions remain manageable when the free plan is disabled', async () => {
    plans[0].disabled = true;
    try {
      await seed({ status: 'active', periodEnd: PAST });
      const result = await read();
      expect(result.currentPlan).toBeNull();
      expect(result.subscription).toBeNull();
      expect(result.billingSubscription).toMatchObject({
        status: 'active',
        priceId: 'price_pro',
        customerId: 'cus_a',
      });
    } finally {
      delete plans[0].disabled;
    }
  });

  test.each([
    ['active', FUTURE, null],
    ['active', FUTURE, PAST],
    ['active', null, PAST],
    ['trialing', FUTURE, FUTURE],
    ['trialing', null, FUTURE],
    ['trialing', FUTURE, null],
  ] as const)('%s grants access with valid known deadlines (periodEnd=%s, trialEnd=%s)', async (status, periodEnd, trialEnd) => {
    await seed({ status, periodEnd, trialEnd });
    const result = await read();
    expect(result.currentPlan?.id).toBe('pro');
    expect(result.subscription?.status).toBe(status);
    expect(result.billingSubscription).toEqual(result.subscription);
  });

  test.each([
    ['active', PAST, null],
    ['active', NOW, null],
    ['active', PAST, FUTURE],
    ['trialing', FUTURE, PAST],
    ['trialing', FUTURE, NOW],
    ['trialing', PAST, FUTURE],
    ['trialing', NOW, FUTURE],
    ['trialing', null, PAST],
    ['trialing', null, NOW],
    ['trialing', PAST, null],
    ['trialing', NOW, null],
  ] as const)('%s denies expired access but preserves billing (periodEnd=%s, trialEnd=%s)', async (status, periodEnd, trialEnd) => {
    await seed({ status, periodEnd, trialEnd });
    const result = await read();
    expect(result.currentPlan?.id).toBe('free');
    expect(result.subscription).toBeNull();
    expect(result.billingSubscription).toMatchObject({
      priceId: 'price_pro',
      customerId: 'cus_a',
      status,
      currentPeriodEnd: periodEnd ?? undefined,
      trialEndDate: trialEnd ?? undefined,
    });
  });

  test.each([
    'active',
    'trialing',
  ] as const)('%s without end dates retains legacy paid access and billing management', async (status) => {
    await seed({ status, periodEnd: null, trialEnd: null });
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

  test.each([
    'active',
    'trialing',
  ] as const)('keeps lifetime access alongside an expired %s subscription', async (status) => {
    await seed({ id: 'expired', status, periodEnd: PAST, trialEnd: PAST });
    await seed({
      type: 'one_time',
      scene: 'lifetime',
      priceId: 'price_lifetime',
      status: 'completed',
      periodEnd: PAST,
      trialEnd: PAST,
      createdAt: new Date('2026-02-01'),
    });
    const result = await read();
    expect(result.currentPlan?.id).toBe('lifetime');
    expect(result.subscription).toBeNull();
    expect(result.billingSubscription?.id).toBe('expired');
  });

  test.each([
    'active',
    'trialing',
  ] as const)('does not use another account valid %s subscription to replace expired access', async (status) => {
    await seed({ id: 'own_expired', status, periodEnd: PAST, trialEnd: PAST });
    await seed({
      id: 'other_valid',
      userId: 'user_b',
      customerId: 'cus_b',
      subscriptionId: 'sub_b',
      status,
      periodEnd: FUTURE,
      trialEnd: FUTURE,
      createdAt: new Date('2026-02-01'),
    });
    const result = await read();
    expect(result.currentPlan?.id).toBe('free');
    expect(result.subscription).toBeNull();
    expect(result.billingSubscription).toMatchObject({
      id: 'own_expired',
      customerId: 'cus_a',
    });
  });

  test('skips a newer expired subscription when selecting paid entitlements', async () => {
    await seed({ id: 'old_valid', periodEnd: FUTURE });
    await seed({
      id: 'latest_expired',
      periodEnd: PAST,
      createdAt: new Date('2026-02-01'),
    });
    const result = await read();
    expect(result.currentPlan?.id).toBe('pro');
    expect(result.subscription?.id).toBe('old_valid');
    expect(result.billingSubscription?.id).toBe('latest_expired');
  });

  test('keeps recovery available for a price removed from configuration', async () => {
    await seed({ priceId: 'retired_price', status: 'unpaid' });
    expect((await read()).billingSubscription?.priceId).toBe('retired_price');
  });
});
