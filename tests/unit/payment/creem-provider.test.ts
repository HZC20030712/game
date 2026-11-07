import { createHmac } from 'node:crypto';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createCheckout: vi.fn(),
}));

const dbMocks = vi.hoisted(() => ({
  update: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
}));

vi.mock('creem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('creem')>();
  return {
    ...actual,
    Creem: class {
      checkouts = {
        create: mocks.createCheckout,
      };
    },
  };
});

vi.mock('@/db', () => ({
  getDb: () => dbMocks,
}));

vi.mock('@/notification', () => ({
  sendPaymentNotification: vi.fn(),
}));

import { CreemProvider } from '@/payment/provider/creem';
import { user } from '@/db/auth.schema';
import { sendPaymentNotification } from '@/notification';

const WEBHOOK_SECRET = 'whsec_test';
const SUBSCRIPTION_TIMESTAMP = '2026-09-05T00:00:00.000Z';

function createSubscriptionPayload(eventType: string): string {
  return JSON.stringify({
    id: `evt_${eventType.replace('.', '_')}`,
    eventType,
    created_at: Date.parse(SUBSCRIPTION_TIMESTAMP),
    object: {
      id: 'sub_creem_buyer',
      mode: 'test',
      object: 'subscription',
      customer: {
        id: 'cus_creem_buyer',
        mode: 'test',
        object: 'customer',
        email: 'buyer@example.com',
        country: 'US',
        created_at: SUBSCRIPTION_TIMESTAMP,
        updated_at: SUBSCRIPTION_TIMESTAMP,
      },
      product: {
        id: 'PROD_monthly',
        mode: 'test',
        object: 'product',
        name: 'Pro Monthly',
        description: 'Monthly plan',
        price: 990,
        currency: 'USD',
        billing_type: 'recurring',
        billing_period: 'every-month',
        status: 'active',
        tax_mode: 'inclusive',
        tax_category: 'saas',
        created_at: SUBSCRIPTION_TIMESTAMP,
        updated_at: SUBSCRIPTION_TIMESTAMP,
      },
      collection_method: 'charge_automatically',
      status: 'active',
      current_period_start_date: SUBSCRIPTION_TIMESTAMP,
      current_period_end_date: '2026-10-05T00:00:00.000Z',
      created_at: SUBSCRIPTION_TIMESTAMP,
      updated_at: SUBSCRIPTION_TIMESTAMP,
    },
  });
}

async function dispatchSubscriptionEvent(eventType: string) {
  const payload = createSubscriptionPayload(eventType);
  const signature = createHmac('sha256', WEBHOOK_SECRET)
    .update(payload)
    .digest('hex');
  await new CreemProvider().handleWebhookEvent(payload, signature);
}

function createCheckoutPayload(billingType: 'onetime' | 'recurring'): string {
  const timestamp = '2026-09-05T00:00:00.000Z';
  return JSON.stringify({
    id: 'evt_checkout_completed',
    eventType: 'checkout.completed',
    created_at: Date.parse(timestamp),
    object: {
      id: 'CHK_test',
      mode: 'test',
      object: 'checkout',
      status: 'completed',
      request_id: 'checkout_dedup_key',
      metadata: {
        paymentReference: 'checkout_ref',
        userId: 'user_buyer',
      },
      product: {
        id: 'PROD_lifetime',
        mode: 'test',
        object: 'product',
        name: 'Lifetime',
        description: 'Lifetime plan',
        price: 19900,
        currency: 'USD',
        billing_type: billingType,
        billing_period: billingType === 'recurring' ? 'every-month' : 'once',
        status: 'active',
        tax_mode: 'inclusive',
        tax_category: 'saas',
        created_at: timestamp,
        updated_at: timestamp,
      },
      customer: {
        id: 'cus_creem_buyer',
        mode: 'test',
        object: 'customer',
        email: 'buyer@example.com',
        country: 'US',
        created_at: timestamp,
        updated_at: timestamp,
      },
    },
  });
}

describe('Creem provider boundary', () => {
  beforeEach(() => {
    process.env.CREEM_API_KEY = 'key_test';
    process.env.CREEM_WEBHOOK_SECRET = WEBHOOK_SECRET;
    dbMocks.update.mockReset();
    dbMocks.select.mockReturnValue({
      from: () => ({ where: () => ({ limit: async () => [] }) }),
    });
    dbMocks.insert.mockReset();
    mocks.createCheckout.mockReset();
    mocks.createCheckout.mockResolvedValue({
      id: 'CHK_test',
      checkoutUrl: 'https://checkout.creem.io/pay/CHK_test',
    });
  });

  test('creates a hosted Creem checkout session', async () => {
    const provider = new CreemProvider();

    await expect(
      provider.createCheckout({
        planId: 'pro',
        priceId: 'PROD_monthly',
        customerEmail: 'buyer@example.com',
        metadata: { paymentReference: 'checkout_ref' },
      })
    ).resolves.toEqual({
      id: 'CHK_test',
      url: 'https://checkout.creem.io/pay/CHK_test',
    });

    expect(mocks.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 'PROD_monthly',
        successUrl: '',
        requestId: 'checkout_ref',
        metadata: { paymentReference: 'checkout_ref' },
      })
    );
  });

  test('appends the site theme to the hosted checkout URL', async () => {
    const provider = new CreemProvider();

    const dark = await provider.createCheckout({
      planId: 'pro',
      priceId: 'PROD_monthly',
      customerEmail: 'buyer@example.com',
      theme: 'dark',
    });
    expect(dark.url).toBe('https://checkout.creem.io/pay/CHK_test?theme=dark');

    mocks.createCheckout.mockResolvedValue({
      id: 'CHK_test',
      checkoutUrl:
        'https://checkout.creem.io/pay/CHK_test?discount_code=LAUNCH50',
    });

    const light = await provider.createCheckout({
      planId: 'pro',
      priceId: 'PROD_monthly',
      customerEmail: 'buyer@example.com',
      theme: 'light',
    });
    expect(light.url).toBe(
      'https://checkout.creem.io/pay/CHK_test?discount_code=LAUNCH50&theme=light'
    );
  });

  test('backfills the metadata user customer ID from a signed completed checkout', async () => {
    const provider = new CreemProvider();
    const where = vi.fn().mockResolvedValue(undefined);
    const set = vi.fn().mockReturnValue({ where });
    const values = vi.fn().mockResolvedValue(undefined);
    dbMocks.update.mockReturnValue({ set });
    dbMocks.insert.mockReturnValue({ values });
    const payload = createCheckoutPayload('onetime');
    const signature = createHmac('sha256', WEBHOOK_SECRET)
      .update(payload)
      .digest('hex');

    await provider.handleWebhookEvent(payload, signature);

    expect(dbMocks.update).toHaveBeenCalledExactlyOnceWith(user);
    expect(set).toHaveBeenCalledExactlyOnceWith({
      customerId: 'cus_creem_buyer',
      updatedAt: expect.any(Date),
    });
    expect(where).toHaveBeenCalledOnce();
    expect(
      new SQLiteSyncDialect().sqlToQuery(where.mock.calls[0][0])
    ).toMatchObject({
      sql: '"user"."id" = ?',
      params: ['user_buyer'],
    });
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cus_creem_buyer',
        userId: 'user_buyer',
        paid: true,
        sessionId: 'checkout_ref',
      })
    );
  });

  describe.each([
    'onetime',
    'recurring',
  ] as const)('%s checkout replay', (billingType) => {
    async function dispatchCheckout() {
      const payload = createCheckoutPayload(billingType);
      const signature = createHmac('sha256', WEBHOOK_SECRET)
        .update(payload)
        .digest('hex');
      await new CreemProvider().handleWebhookEvent(payload, signature);
    }

    beforeEach(() => {
      dbMocks.update.mockReturnValue({
        set: vi
          .fn()
          .mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
      });
    });

    test.each([
      false,
      true,
    ])('acknowledges duplicate insert (wrapped: %s)', async (wrapped) => {
      const cause = new Error(
        'D1_ERROR: UNIQUE constraint failed: payment.invoice_id'
      );
      const error = wrapped
        ? new DrizzleQueryError('insert into payment ...', [], cause)
        : cause;
      const values = vi.fn().mockRejectedValueOnce(error);
      dbMocks.insert.mockReturnValue({ values });

      await expect(dispatchCheckout()).resolves.toBeUndefined();

      expect(values).toHaveBeenCalledOnce();
      expect(sendPaymentNotification).not.toHaveBeenCalled();
    });

    test.each([
      'D1_ERROR: FOREIGN KEY constraint failed',
      'D1_ERROR: database is locked during unique lookup',
    ])('retries a wrapped database error: %s', async (message) => {
      const values = vi
        .fn()
        .mockRejectedValueOnce(
          new DrizzleQueryError(
            'insert into payment ...',
            [],
            new Error(message)
          )
        )
        .mockResolvedValueOnce(undefined);
      dbMocks.insert.mockReturnValue({ values });

      await expect(dispatchCheckout()).rejects.toThrow(
        'Failed to handle Creem webhook event'
      );
      expect(sendPaymentNotification).not.toHaveBeenCalled();
      await expect(dispatchCheckout()).resolves.toBeUndefined();
      expect(values).toHaveBeenCalledTimes(2);
      expect(sendPaymentNotification).toHaveBeenCalledTimes(
        billingType === 'onetime' ? 1 : 0
      );
    });
  });

  test('rejects an invalid signature with a typed error', async () => {
    const payload = JSON.stringify({
      id: 'evt_bad_signature',
      eventType: 'checkout.completed',
      created_at: 1_757_000_000,
      object: {},
    });

    await expect(
      new CreemProvider().handleWebhookEvent(payload, 'invalid-signature')
    ).rejects.toMatchObject({
      name: 'InvalidWebhookSignatureError',
      message: 'Invalid Creem webhook signature',
    });
  });

  test.each([
    ['subscription.expired', 'past_due'],
    ['subscription.unpaid', 'unpaid'],
  ])('maps %s to lifecycle state %s', async (eventType, status) => {
    const returning = vi.fn().mockResolvedValue([{ id: 'payment_creem' }]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    dbMocks.update.mockReturnValue({ set });

    await dispatchSubscriptionEvent(eventType);

    expect(set).toHaveBeenCalledExactlyOnceWith({
      status,
      priceId: 'PROD_monthly',
      interval: 'month',
      updatedAt: expect.any(Date),
    });
    expect(where).toHaveBeenCalledOnce();
    const query = new SQLiteSyncDialect().sqlToQuery(where.mock.calls[0][0]);
    expect(query.sql).toContain('"payment"."subscription_id" = ?');
    expect(query.params).toContain('sub_creem_buyer');
  });

  test('retries subscription.paid when checkout.completed has not created its row', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'payment_creem' }]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    dbMocks.update.mockReturnValue({ set });

    await expect(
      dispatchSubscriptionEvent('subscription.paid')
    ).rejects.toThrow('Failed to handle Creem webhook event');
    await expect(
      dispatchSubscriptionEvent('subscription.paid')
    ).resolves.toBeUndefined();

    expect(returning).toHaveBeenCalledTimes(2);
  });

  test.each([
    'subscription.paid',
    'subscription.active',
    'subscription.update',
    'subscription.canceled',
    'subscription.scheduled_cancel',
    'subscription.expired',
    'subscription.past_due',
    'subscription.unpaid',
    'subscription.trialing',
    'subscription.paused',
  ])('does not acknowledge %s when its payment row is missing', async (eventType) => {
    const returning = vi.fn().mockResolvedValue([]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    dbMocks.update.mockReturnValue({ set });

    await expect(dispatchSubscriptionEvent(eventType)).rejects.toThrow(
      'Failed to handle Creem webhook event'
    );
  });
});

describe('Creem subscription state with persisted rows', () => {
  afterEach(() => {
    // Never retain implementations bound to a test's closed database client.
    dbMocks.update.mockReset();
    dbMocks.select.mockReset();
  });

  test('applies lifecycle events and keeps cancellation terminal', async () => {
    process.env.CREEM_API_KEY = 'key_test';
    process.env.CREEM_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const client = createClient({ url: ':memory:' });
    try {
      await client.executeMultiple(`CREATE TABLE payment (
        id TEXT PRIMARY KEY, subscription_id TEXT, status TEXT, paid INTEGER,
        price_id TEXT, interval TEXT, period_start INTEGER, period_end INTEGER,
        trial_start INTEGER, trial_end INTEGER, cancel_at_period_end INTEGER,
        updated_at INTEGER
      );
      INSERT INTO payment (id,subscription_id,status,paid) VALUES
        ('payment_creem','sub_creem_buyer','active',1);
      `);
      const db = drizzle(client);
      dbMocks.update.mockImplementation(db.update.bind(db));
      dbMocks.select.mockImplementation(db.select.bind(db));
      const send = async (type: string, offset: number) => {
        const event = JSON.parse(createSubscriptionPayload(type));
        event.id += `_${offset}`;
        event.created_at += offset;
        const body = JSON.stringify(event);
        const signature = createHmac('sha256', WEBHOOK_SECRET)
          .update(body)
          .digest('hex');
        await new CreemProvider().handleWebhookEvent(body, signature);
      };
      const row = async () =>
        (await client.execute('SELECT * FROM payment')).rows[0];
      await send('subscription.unpaid', 1000);
      expect((await row()).status).toBe('unpaid');
      await send('subscription.paid', 2000);
      expect((await row()).status).toBe('active');
      await send('subscription.scheduled_cancel', 3000);
      expect((await row()).cancel_at_period_end).toBe(1);
      await send('subscription.canceled', 5000);
      for (const type of [
        'subscription.paid',
        'subscription.active',
        'subscription.update',
        'subscription.trialing',
      ]) {
        await send(type, 4500);
        await send(type, 6000);
        expect((await row()).status).toBe('canceled');
      }
    } finally {
      client.close();
    }
  });

  test.each([
    'subscription.update',
    'subscription.paid',
  ])('%s persists changed product and billing interval', async (eventType) => {
    process.env.CREEM_API_KEY = 'key_test';
    process.env.CREEM_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const client = createClient({ url: ':memory:' });
    try {
      await client.executeMultiple(`CREATE TABLE payment (
          id TEXT PRIMARY KEY, subscription_id TEXT, status TEXT, paid INTEGER,
          price_id TEXT, interval TEXT, period_start INTEGER, period_end INTEGER,
          trial_start INTEGER, trial_end INTEGER, cancel_at_period_end INTEGER,
          updated_at INTEGER
        );
        INSERT INTO payment (id,subscription_id,status,paid,price_id,interval) VALUES
          ('payment_creem','sub_creem_buyer','active',1,'PROD_monthly','month'),
          ('other_payment','sub_other','active',1,'PROD_monthly','month');
        `);
      const db = drizzle(client);
      dbMocks.update.mockImplementation(db.update.bind(db));
      dbMocks.select.mockImplementation(db.select.bind(db));
      const send = async (offset: number, yearly: boolean) => {
        const event = JSON.parse(createSubscriptionPayload(eventType));
        event.created_at += offset;
        event.object.product.id = yearly ? 'PROD_yearly' : 'PROD_monthly';
        event.object.product.billing_period = yearly
          ? 'every-year'
          : 'every-month';
        const body = JSON.stringify(event);
        await new CreemProvider().handleWebhookEvent(
          body,
          createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex')
        );
      };
      const row = async () =>
        (
          await client.execute(
            "SELECT price_id,interval FROM payment WHERE id='payment_creem'"
          )
        ).rows[0];
      await send(2000, true);
      expect(await row()).toMatchObject({
        price_id: 'PROD_yearly',
        interval: 'year',
      });
      await send(3000, false);
      expect(await row()).toMatchObject({
        price_id: 'PROD_monthly',
        interval: 'month',
      });
      const other = (
        await client.execute(
          "SELECT price_id,interval FROM payment WHERE id='other_payment'"
        )
      ).rows[0];
      expect(other).toMatchObject({
        price_id: 'PROD_monthly',
        interval: 'month',
      });
    } finally {
      client.close();
    }
  });

  test('rejects malformed subscription payloads before accessing a working database', async () => {
    process.env.CREEM_API_KEY = 'key_test';
    process.env.CREEM_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const client = createClient({ url: ':memory:' });
    try {
      await client.executeMultiple(`CREATE TABLE payment (
        id TEXT PRIMARY KEY, subscription_id TEXT, status TEXT, paid INTEGER,
        price_id TEXT, interval TEXT, period_start INTEGER, period_end INTEGER,
        trial_start INTEGER, trial_end INTEGER, cancel_at_period_end INTEGER,
        updated_at INTEGER
      );
      INSERT INTO payment (id,subscription_id,status,paid) VALUES
        ('payment_creem','sub_creem_buyer','unpaid',0);
      `);
      const db = drizzle(client);
      dbMocks.update.mockImplementation(db.update.bind(db));
      dbMocks.select.mockImplementation(db.select.bind(db));
      const before = (await client.execute('SELECT * FROM payment')).rows;
      const event = JSON.parse(createSubscriptionPayload('subscription.paid'));
      // The SDK validates the subscription object, not the envelope timestamp.
      delete event.object.product;
      const body = JSON.stringify(event);
      const signature = createHmac('sha256', WEBHOOK_SECRET)
        .update(body)
        .digest('hex');
      await expect(
        new CreemProvider().handleWebhookEvent(body, signature)
      ).rejects.toThrow('Failed to handle Creem webhook event');
      expect(dbMocks.update).not.toHaveBeenCalled();
      expect(dbMocks.select).not.toHaveBeenCalled();
      expect((await client.execute('SELECT * FROM payment')).rows).toEqual(
        before
      );

      // Prove this same database can process and persist a valid webhook.
      await dispatchSubscriptionEvent('subscription.paid');
      expect(dbMocks.update).toHaveBeenCalledOnce();
      expect(
        (await client.execute('SELECT * FROM payment')).rows[0]
      ).toMatchObject({
        status: 'active',
        paid: 1,
        price_id: 'PROD_monthly',
        interval: 'month',
      });
    } finally {
      client.close();
    }
  });
});
