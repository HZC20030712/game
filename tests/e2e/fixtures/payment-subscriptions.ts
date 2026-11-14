import type { APIRequestContext } from '@playwright/test';
import type { WaffoPancake } from '@waffo/pancake-ts';
import type { Creem } from 'creem';
import type Stripe from 'stripe';
import { waitForE2EPayment } from './auth';

/**
 * Sandbox subscriptions left running keep renewing and send merchant
 * notifications for every period. Payment specs cancel every subscription
 * they create, looked up at the provider by buyer email so cleanup still works
 * when a test failed before its webhook arrived.
 *
 * A target is one test user's email, or E2E_BUYER_EMAIL to sweep leftovers
 * from interrupted runs. Only test-mode E2E buyers are ever matched.
 */
export const E2E_BUYER_EMAIL = /^e2e-[^@\s]*@example\.test$/i;

type Target = string | RegExp;
/** dryRun returns the live IDs without canceling them. */
type CancelOptions = { dryRun?: boolean };

function matches(target: Target, email: string | null | undefined) {
  if (!email || !E2E_BUYER_EMAIL.test(email)) return false;
  return typeof target === 'string'
    ? email.toLowerCase() === target.toLowerCase()
    : target.test(email);
}

/**
 * After canceling, let the provider's webhook reach the local app before the
 * test user is deleted, so the delivery does not target a removed user.
 * Best effort: the provider-side cancellation is already verified.
 */
export async function waitForLocalCancellation(
  request: APIRequestContext,
  email: string,
  timeoutMs = 30_000
) {
  // One immediate read: only wait when the app recorded a subscription.
  const current = await waitForE2EPayment(request, email, {
    timeoutMs: 1_000,
  });
  if (!current?.subscription) return;
  await waitForE2EPayment(request, email, {
    timeoutMs,
    predicate: ({ subscription }) =>
      subscription?.status === 'canceled' ||
      subscription?.cancelAtPeriodEnd === true,
  });
}

function assertNoneLive(provider: string, live: string[]) {
  if (live.length > 0) {
    throw new Error(
      `${provider} E2E subscriptions are still live after cleanup: ${live.join(', ')}`
    );
  }
}

// Stripe cancels immediately; no further invoices or renewal events.
const STRIPE_LIVE = new Set<Stripe.Subscription.Status>([
  'active',
  'trialing',
  'past_due',
  'unpaid',
  'incomplete',
  'paused',
]);

async function liveStripeSubscriptions(stripe: Stripe, target: Target) {
  const live: Stripe.Subscription[] = [];
  const customers =
    typeof target === 'string'
      ? stripe.customers.list({ email: target, limit: 100 })
      : stripe.customers.list({ limit: 100 });
  for await (const customer of customers) {
    if (!matches(target, customer.email)) continue;
    for await (const subscription of stripe.subscriptions.list({
      customer: customer.id,
      status: 'all',
      limit: 100,
    })) {
      if (STRIPE_LIVE.has(subscription.status)) live.push(subscription);
    }
  }
  return live;
}

export async function cancelStripeSubscriptions(
  stripe: Stripe,
  target: Target,
  { dryRun = false }: CancelOptions = {}
) {
  const live = await liveStripeSubscriptions(stripe, target);
  if (dryRun) return live.map(({ id }) => id);
  const canceled: string[] = [];
  for (const subscription of live) {
    if (subscription.status === 'incomplete') {
      // A declined Checkout leaves an incomplete subscription owned by the
      // still-open session; Stripe only allows ending it by expiring that
      // session.
      // Stripe rejects combining the subscription and status filters.
      for await (const session of stripe.checkout.sessions.list({
        subscription: subscription.id,
        limit: 100,
      })) {
        if (session.status === 'open') {
          await stripe.checkout.sessions.expire(session.id);
        }
      }
      const current = await stripe.subscriptions.retrieve(subscription.id);
      if (!STRIPE_LIVE.has(current.status)) {
        canceled.push(subscription.id);
        continue;
      }
    }
    await stripe.subscriptions.cancel(subscription.id);
    canceled.push(subscription.id);
  }
  assertNoneLive(
    'Stripe',
    (await liveStripeSubscriptions(stripe, target)).map(({ id }) => id)
  );
  return canceled;
}

// Creem supports immediate cancellation, including scheduled cancellations.
const CREEM_LIVE = new Set([
  'active',
  'trialing',
  'past_due',
  'unpaid',
  'paused',
  'scheduled_cancel',
]);

async function liveCreemSubscriptions(creem: Creem, target: Target) {
  const live: string[] = [];
  for (let page = 1; ; page += 1) {
    const { items } = await creem.subscriptions.searchSubscriptions(page, 100);
    for (const subscription of items) {
      const email =
        typeof subscription.customer === 'string'
          ? null
          : subscription.customer.email;
      if (CREEM_LIVE.has(subscription.status) && matches(target, email)) {
        live.push(subscription.id);
      }
    }
    if (items.length < 100) return live;
  }
}

export async function cancelCreemSubscriptions(
  creem: Creem,
  target: Target,
  { dryRun = false }: CancelOptions = {}
) {
  const live = await liveCreemSubscriptions(creem, target);
  if (dryRun) return live;
  const canceled: string[] = [];
  for (const id of live) {
    await creem.subscriptions.cancel(id, { mode: 'immediate' });
    canceled.push(id);
  }
  assertNoneLive('Creem', await liveCreemSubscriptions(creem, target));
  return canceled;
}

// Waffo has no immediate cancel for an active subscription: cancellation
// moves it to `canceling`, which never renews or charges again and ends at
// the period end. Pending and past-due orders are canceled immediately.
// https://docs.waffo.ai/api-reference/endpoints/subscriptions/cancel-subscription
const WAFFO_LIVE = ['pending', 'active', 'trialing', 'past_due'];

type WaffoOrder = { id: string; buyerEmail: string | null; testMode: boolean };

async function waffoStoreId(client: WaffoPancake) {
  const result = await client.graphql.query<{
    onetimeProduct: { storeId: string } | null;
  }>({
    query: 'query ($id: String!) { onetimeProduct(id: $id) { storeId } }',
    variables: { id: process.env.VITE_WAFFO_PRODUCT_LIFETIME },
  });
  const storeId = result.data?.onetimeProduct?.storeId;
  if (!storeId) throw new Error('Waffo Lifetime product store was not found');
  return storeId;
}

async function liveWaffoOrders(
  client: WaffoPancake,
  storeId: string,
  target: Target
) {
  const buyerEmail =
    typeof target === 'string'
      ? { eq: target }
      : { startsWith: 'e2e-', endsWith: '@example.test' };
  const live: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const result = await client.graphql.query<{
      subscriptionOrders: WaffoOrder[] | null;
    }>({
      query: `query ($storeId: String!, $offset: Int, $filter: SubscriptionOrderFilter) {
        subscriptionOrders(storeId: $storeId, limit: 100, offset: $offset, filter: $filter) {
          id buyerEmail testMode
        }
      }`,
      variables: {
        storeId,
        offset,
        filter: { buyerEmail, status: { in: WAFFO_LIVE } },
      },
    });
    if (result.errors?.length) {
      throw new Error(`Waffo order query failed: ${result.errors[0]?.message}`);
    }
    const orders = result.data?.subscriptionOrders ?? [];
    for (const order of orders) {
      if (order.testMode && matches(target, order.buyerEmail)) {
        live.push(order.id);
      }
    }
    if (orders.length < 100) return live;
  }
}

export async function cancelWaffoSubscriptions(
  client: WaffoPancake,
  target: Target,
  { dryRun = false }: CancelOptions = {}
) {
  const storeId = await waffoStoreId(client);
  const live = await liveWaffoOrders(client, storeId, target);
  if (dryRun) return live;
  const canceled: string[] = [];
  for (const orderId of live) {
    await client.orders.cancelSubscription({ orderId });
    canceled.push(orderId);
  }
  assertNoneLive('Waffo', await liveWaffoOrders(client, storeId, target));
  return canceled;
}
