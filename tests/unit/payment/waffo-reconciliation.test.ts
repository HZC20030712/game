import { generateKeyPairSync, sign } from 'node:crypto';
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  batch: vi.fn(),
}));

vi.mock('@waffo/pancake-ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@waffo/pancake-ts')>();
  return {
    ...actual,
    WaffoPancake: class {
      graphql = { query: mocks.query };
    },
  };
});
vi.mock('@/db', () => ({ getDb: () => mocks }));
vi.mock('@/notification', () => ({ sendPaymentNotification: vi.fn() }));

import { WaffoProvider } from '@/payment/provider/waffo';
import { sendPaymentNotification } from '@/notification';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
const NOW = 1_800_000_000_000;

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      subscriptionOrder: {
        id: 'ORD_subscription',
        status: 'active',
        billingPeriod: 'monthly',
        currentPeriodStart: '2026-10-08',
        currentPeriodEnd: '2026-11-08',
        subscriptionProduct: { id: 'PROD_monthly' },
        payments: [],
        ...overrides,
      },
    },
  };
}

function mockReplacementSnapshots(
  nextOverrides: Record<string, unknown> = {},
  originOverrides: Record<string, unknown> = {}
) {
  mocks.query.mockImplementation(
    async ({ variables }: { variables: { id: string } }) =>
      variables.id === 'ORD_replacement'
        ? snapshot({
            id: 'ORD_replacement',
            billingPeriod: 'yearly',
            currentPeriodEnd: '2027-10-08',
            subscriptionProduct: { id: 'PROD_yearly' },
            changeOriginOrderId: 'ORD_subscription',
            supersededByOrderId: null,
            merchantProvidedBuyerIdentity: 'user_test',
            orderMerchantExternalId: 'ref_replacement',
            ...nextOverrides,
          })
        : snapshot({
            status: 'closed',
            changeOriginOrderId: null,
            supersededByOrderId: 'ORD_replacement',
            merchantProvidedBuyerIdentity: 'user_test',
            ...originOverrides,
          })
  );
}

async function dispatch(
  eventType: string,
  dataOverrides: Record<string, unknown> = {}
) {
  const payload = JSON.stringify({
    id: `delivery_${eventType}`,
    eventId: `event_${eventType}`,
    eventType,
    mode: 'test',
    timestamp: '2026-08-01T00:00:00.000Z',
    data: {
      orderId: 'ORD_subscription',
      paymentId: 'PAY_first',
      orderStatus: 'active',
      currentPeriodStart: '2026-08-01',
      currentPeriodEnd: '2026-09-01',
      billingPeriod: 'monthly',
      orderMetadata: { userId: 'user_test', priceId: 'PROD_obsolete' },
      productMetadata: { priceId: 'PROD_obsolete' },
      amount: '9.90',
      ...dataOverrides,
    },
  });
  const timestamp = Date.now();
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(`${timestamp}.${payload}`),
    keys.privateKey
  ).toString('base64');
  await new WaffoProvider().handleWebhookEvent(
    payload,
    `t=${timestamp},v1=${signature}`
  );
}

// Explicit barriers make race tests independent of timers and query speed.
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let client: Client;
async function row() {
  return (
    await client.execute("SELECT * FROM payment WHERE id='ORD_subscription'")
  ).rows[0];
}

describe('Waffo reconciliation with signed events and persisted state', () => {
  beforeEach(async () => {
    vi.stubEnv('WAFFO_MERCHANT_ID', 'MER_test');
    vi.stubEnv('WAFFO_PRIVATE_KEY', 'test');
    vi.stubEnv('WAFFO_WEBHOOK_TEST_PUBLIC_KEY', String(publicKey));
    client = createClient({ url: ':memory:' });
    await client.executeMultiple(`CREATE TABLE payment (
      id TEXT PRIMARY KEY, price_id TEXT NOT NULL, user_id TEXT NOT NULL,
      customer_id TEXT NOT NULL, subscription_id TEXT, session_id TEXT,
      invoice_id TEXT UNIQUE, type TEXT NOT NULL,
      scene TEXT, interval TEXT, status TEXT NOT NULL, paid INTEGER NOT NULL,
      period_start INTEGER, period_end INTEGER, cancel_at_period_end INTEGER,
      trial_start INTEGER, trial_end INTEGER, created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO payment
      (id,price_id,user_id,customer_id,subscription_id,invoice_id,type,status,paid,created_at,updated_at)
    VALUES
      ('ORD_subscription','PROD_monthly','user_test','user_test','ORD_subscription','PAY_first','subscription','active',1,1,1),
      ('other','PROD_other','user_other','user_other','ORD_other','PAY_other','subscription','active',1,1,1);
    `);
    const db = drizzle(client);
    mocks.select.mockImplementation(db.select.bind(db));
    mocks.insert.mockImplementation(db.insert.bind(db));
    mocks.update.mockImplementation(db.update.bind(db));
    mocks.batch.mockImplementation(db.batch.bind(db));
    mocks.query.mockResolvedValue(snapshot());
  });

  afterEach(() => {
    client.close();
    vi.unstubAllEnvs();
  });

  test.each([
    'subscription.renewed',
    'subscription.recovered',
    'subscription.plan_changed',
    'subscription.canceling',
    'subscription.uncanceled',
    'subscription.past_due',
  ])('%s uses current state even when the event describes an older period', async (type) => {
    mocks.query.mockResolvedValue(
      snapshot({
        status: 'past_due',
        billingPeriod: 'yearly',
        currentPeriodEnd: '2027-10-08',
        subscriptionProduct: { id: 'PROD_yearly' },
      })
    );
    await dispatch(type);
    await dispatch(type);
    expect(await row()).toMatchObject({
      status: 'past_due',
      paid: 1,
      price_id: 'PROD_yearly',
      interval: 'year',
      period_end: Date.parse('2027-10-08'),
      cancel_at_period_end: 0,
    });
    expect(mocks.query).toHaveBeenCalledWith(
      expect.objectContaining({ variables: { id: 'ORD_subscription' } })
    );
    expect(
      (await client.execute("SELECT * FROM payment WHERE id='other'")).rows[0]
    ).toMatchObject({ price_id: 'PROD_other', updated_at: 1 });
  });

  test.each([
    'subscription.activated',
    'subscription.recovered',
  ])('%s preserves a current trialing subscription and later activation', async (type) => {
    if (type === 'subscription.activated') {
      await client.execute("DELETE FROM payment WHERE id='ORD_subscription'");
    }
    mocks.query.mockResolvedValue(snapshot({ status: 'trialing' }));
    await dispatch(type);
    expect(await row()).toMatchObject({
      status: 'trialing',
      paid: 1,
      period_end: Date.parse('2026-11-08'),
    });
    mocks.query.mockResolvedValue(snapshot({ status: 'active' }));
    await dispatch('subscription.renewed');
    expect(await row()).toMatchObject({ status: 'active', paid: 1 });
  });

  test.each([
    'subscription.canceled',
    'refund.succeeded',
  ])('a concurrent %s survives a late active snapshot and activation replay', async (restrictiveEvent) => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    const started = deferred<void>();
    const stale = deferred<ReturnType<typeof snapshot>>();
    mocks.query.mockImplementationOnce(() => {
      started.resolve();
      return stale.promise;
    });
    const updating = dispatch('subscription.renewed');
    await started.promise;
    await dispatch(restrictiveEvent);
    stale.resolve(snapshot());
    await expect(updating).rejects.toThrow(
      'Failed to handle Waffo webhook event'
    );
    await dispatch('subscription.activated');
    await dispatch('subscription.recovered');
    expect(await row()).toMatchObject({
      status:
        restrictiveEvent === 'subscription.canceled' ? 'canceled' : 'active',
      paid: 0,
    });
    expect(Number((await row()).updated_at)).toBeGreaterThanOrEqual(NOW);
    expect(sendPaymentNotification).not.toHaveBeenCalled();
  });

  test('a revision conflict fails the event so its redelivery refetches', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    const started = deferred<void>();
    const stale = deferred<ReturnType<typeof snapshot>>();
    mocks.query.mockImplementationOnce(() => {
      started.resolve();
      return stale.promise;
    });
    const first = dispatch('subscription.renewed');
    await started.promise;
    mocks.query.mockResolvedValue(
      snapshot({
        status: 'canceling',
        billingPeriod: 'yearly',
        currentPeriodEnd: '2027-10-08',
        subscriptionProduct: { id: 'PROD_yearly' },
      })
    );
    await dispatch('subscription.plan_changed');
    stale.resolve(snapshot());
    await expect(first).rejects.toThrow('Failed to handle Waffo webhook event');
    await dispatch('subscription.renewed');
    expect(await row()).toMatchObject({
      price_id: 'PROD_yearly',
      interval: 'year',
      cancel_at_period_end: 1,
      period_end: Date.parse('2027-10-08'),
      updated_at: NOW + 1,
    });
    expect(mocks.query).toHaveBeenCalledTimes(3);
  });

  test.each([
    'canceled',
    'expired',
    'closed',
  ])('late activation persists current terminal state %s', async (status) => {
    await client.execute("DELETE FROM payment WHERE id='ORD_subscription'");
    mocks.query.mockResolvedValue(
      snapshot({ status, currentPeriodStart: null, currentPeriodEnd: null })
    );
    await dispatch('subscription.activated');
    mocks.query.mockResolvedValue(snapshot());
    await dispatch('subscription.renewed');
    expect(await row()).toMatchObject({ status: 'canceled', paid: 0 });
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });

  test('late activation reads current product and historical refund revocation', async () => {
    await client.execute("DELETE FROM payment WHERE id='ORD_subscription'");
    mocks.query.mockResolvedValue(
      snapshot({
        billingPeriod: 'yearly',
        subscriptionProduct: { id: 'PROD_yearly' },
        payments: [{ refundStatus: 'refunded' }],
      })
    );
    await dispatch('subscription.activated');
    expect(await row()).toMatchObject({
      price_id: 'PROD_yearly',
      interval: 'year',
      paid: 0,
    });
  });

  test.each([
    'order.completed',
    'subscription.activated',
  ])('refund before %s retries and its eventual revocation survives replay', async (creation) => {
    await client.execute("DELETE FROM payment WHERE id='ORD_subscription'");
    await expect(dispatch('refund.succeeded')).rejects.toThrow(
      'Failed to handle Waffo webhook event'
    );
    await dispatch(creation);
    await dispatch('refund.succeeded');
    await dispatch(creation);
    expect((await row()).paid).toBe(0);
    expect(sendPaymentNotification).toHaveBeenCalledTimes(
      creation === 'order.completed' ? 1 : 0
    );
  });

  test.each([
    'subscription.renewed',
    'subscription.canceled',
  ])('%s retries when activation has not inserted the local row', async (type) => {
    await client.execute("DELETE FROM payment WHERE id='ORD_subscription'");
    await expect(dispatch(type)).rejects.toThrow(
      'Failed to handle Waffo webhook event'
    );
    expect(mocks.query).not.toHaveBeenCalled();
    await dispatch('subscription.activated');
    await expect(dispatch(type)).resolves.toBeUndefined();
  });

  test.each([
    { data: null },
    { data: { subscriptionOrder: null } },
    { ...snapshot(), errors: [{ message: 'resolver failed' }] },
    snapshot({ id: 'ORD_another' }),
    snapshot({ status: 'unknown' }),
    snapshot({ status: 'pending' }),
    snapshot({ billingPeriod: 'unexpected' }),
    snapshot({ currentPeriodEnd: 'invalid' }),
    snapshot({ currentPeriodEnd: null }),
    snapshot({ currentPeriodEnd: '2026-01-01' }),
    snapshot({ subscriptionProduct: null }),
    snapshot({ payments: null }),
  ])('invalid provider response retries without mutating state: %j', async (response) => {
    mocks.query.mockResolvedValue(response);
    await expect(dispatch('subscription.renewed')).rejects.toThrow(
      'Failed to handle Waffo webhook event'
    );
    expect(await row()).toMatchObject({
      status: 'active',
      paid: 1,
      updated_at: 1,
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  test.each([
    'none',
    'pending',
    'failed',
    'refunded',
  ])('maps GraphQL payment refund status %s without confusing webhook fields', async (refundStatus) => {
    mocks.query.mockResolvedValue(snapshot({ payments: [{ refundStatus }] }));
    await dispatch('subscription.renewed');
    expect((await row()).paid).toBe(refundStatus === 'refunded' ? 0 : 1);
  });

  test('plan-change replacement closes the old order and survives replay and refund', async () => {
    mockReplacementSnapshots();
    const data = {
      orderId: 'ORD_replacement',
      paymentId: 'PAY_replacement',
      merchantProvidedBuyerIdentity: 'user_test',
      orderMetadata: {
        userId: 'user_test',
        paymentReference: 'ref_replacement',
      },
    };
    await dispatch('subscription.plan_changed', data);
    await dispatch('subscription.plan_changed', data);
    expect(await row()).toMatchObject({ status: 'canceled', paid: 0 });
    const replacement = async () =>
      (await client.execute("SELECT * FROM payment WHERE id='ORD_replacement'"))
        .rows[0];
    expect(await replacement()).toMatchObject({
      user_id: 'user_test',
      subscription_id: 'ORD_replacement',
      price_id: 'PROD_yearly',
      interval: 'year',
      paid: 1,
      session_id: 'ref_replacement',
    });
    expect(
      (
        await client.execute(
          "SELECT count(*) AS count FROM payment WHERE user_id='user_test' AND paid=1"
        )
      ).rows[0]?.count
    ).toBe(1);
    await dispatch('refund.succeeded', data);
    await dispatch('subscription.plan_changed', data);
    expect(await replacement()).toMatchObject({ paid: 0 });
    expect(await row()).toMatchObject({ paid: 0 });
  });

  test.each([
    'missing origin',
    'wrong backlink',
    'wrong buyer',
    'pending replacement',
    'invoice collision',
  ])('invalid plan replacement preserves the original entitlement: %s', async (scenario) => {
    mockReplacementSnapshots(
      scenario === 'wrong buyer'
        ? { merchantProvidedBuyerIdentity: 'user_other' }
        : scenario === 'pending replacement'
          ? { status: 'pending' }
          : {},
      scenario === 'wrong backlink'
        ? { supersededByOrderId: 'ORD_unrelated' }
        : {}
    );
    if (scenario === 'missing origin') {
      await client.execute("DELETE FROM payment WHERE id='ORD_subscription'");
    }
    await expect(
      dispatch('subscription.plan_changed', {
        orderId: 'ORD_replacement',
        paymentId:
          scenario === 'invoice collision' ? 'PAY_first' : 'PAY_replacement',
      })
    ).rejects.toThrow('Failed to handle Waffo webhook event');
    expect(
      (await client.execute("SELECT * FROM payment WHERE id='ORD_replacement'"))
        .rows
    ).toHaveLength(0);
    if (scenario !== 'missing origin') {
      expect(await row()).toMatchObject({
        status: 'active',
        paid: 1,
        updated_at: 1,
      });
    }
    expect(
      (await client.execute("SELECT * FROM payment WHERE id='other'")).rows[0]
    ).toMatchObject({ paid: 1, updated_at: 1 });
  });

  test('transport failure retries without mutating state', async () => {
    mocks.query.mockRejectedValue(new Error('network failed'));
    await expect(dispatch('subscription.renewed')).rejects.toThrow(
      'Failed to handle Waffo webhook event'
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  test('a revision conflict returns failure for provider retry', async () => {
    mocks.update.mockReturnValue({
      set: () => ({ where: () => ({ returning: async () => [] }) }),
    });
    await expect(dispatch('subscription.renewed')).rejects.toThrow(
      'Failed to handle Waffo webhook event'
    );
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect((await row()).updated_at).toBe(1);
  });
});
