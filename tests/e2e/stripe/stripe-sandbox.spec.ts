import {
  expect,
  test,
  type APIRequestContext,
  type Frame,
  type Locator,
  type Page,
} from '@playwright/test';
import Stripe from 'stripe';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
  waitForE2EPayment,
  waitForPaidPayment,
} from '../fixtures/auth';
import {
  cancelStripeSubscriptions,
  waitForLocalCancellation,
} from '../fixtures/payment-subscriptions';
import type { E2EUser } from '../fixtures/test-data';

const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
if (!stripeSecretKey?.startsWith('sk_test_')) {
  throw new Error('Stripe sandbox tests require an sk_test_ key');
}

const stripe = new Stripe(stripeSecretKey);

type CheckoutScenario = {
  planId: 'lifetime' | 'pro';
  expectedPriceId: string;
  interval?: 'month' | 'year';
  openPortal?: boolean;
  cardNumber?: string;
  zeroCostPromotionCode?: string;
  promotionCode?: string;
};

type CheckoutArtifacts = {
  subscriptionId?: string;
  sessionId?: string;
  paymentIntentId?: string;
};

const CARD_NUMBER = /card number/i;
// Stripe labels the submit button by checkout mode; it has no test ID.
const SUBMIT_BUTTON = /^(pay|subscribe|start trial|complete order)$/i;

/**
 * Stripe Checkout renders email, card, and submit controls inside a Stripe
 * Elements iframe; the promotion code field stays in the main document. Find
 * the frame (including the main frame) that owns the payment form.
 */
async function stripePaymentForm(page: Page): Promise<Frame> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      const control = frame
        .getByRole('textbox', { name: CARD_NUMBER })
        .or(frame.getByRole('button', { name: SUBMIT_BUTTON }))
        .filter({ visible: true });
      if ((await control.count().catch(() => 0)) > 0) return frame;
    }
    await page.waitForTimeout(250);
  }
  throw new Error('Stripe Checkout payment form was not found');
}

async function fillStripeField(form: Frame, label: RegExp, value: string) {
  const field = form.getByRole('textbox', { name: label }).first();
  await field.waitFor({ state: 'visible', timeout: 60_000 });
  await field.fill(value);
}

/** Every Stripe spec user is created with this email prefix. */
const STRIPE_E2E_EMAIL = /^e2e-stripe-[^@]*@example\.test$/i;

async function cleanupStripeE2ECustomers() {
  // Cancel first: a deleted customer's subscriptions end without a
  // verifiable trace, so make the cancellation explicit and checked.
  await cancelStripeSubscriptions(stripe, STRIPE_E2E_EMAIL);
  for await (const customer of stripe.customers.list({ limit: 100 })) {
    const email = customer.email ?? '';
    if (email.startsWith('e2e-stripe-') && email.endsWith('@example.test')) {
      await stripe.customers.del(customer.id);
    }
  }
}

async function assertPortalPlanChangesEnabled() {
  const configurations = await stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  });
  const configuration = configurations.data.find((item) => item.is_default);
  const subscriptionUpdate = configuration?.features.subscription_update;

  if (
    !subscriptionUpdate?.enabled ||
    !subscriptionUpdate.default_allowed_updates.includes('price')
  ) {
    throw new Error(
      'Stripe Test Mode Customer Portal must allow subscription price updates'
    );
  }
}

async function waitForStripeSubscriptionPrice(
  subscriptionId: string,
  priceId: string
) {
  await expect
    .poll(
      async () => {
        const subscription =
          await stripe.subscriptions.retrieve(subscriptionId);
        return subscription.items.data[0]?.price.id;
      },
      { timeout: 60_000 }
    )
    .toBe(priceId);

  return stripe.subscriptions.retrieve(subscriptionId);
}

async function changeStripePortalInterval(
  page: Page,
  interval: 'Monthly' | 'Yearly'
) {
  await page.waitForURL(/https:\/\/billing\.stripe\.com\//, {
    timeout: 60_000,
  });
  const intervalOption = page.getByRole('radio', { name: interval });
  if (!(await intervalOption.isVisible())) {
    const actionName = /update subscription|update plan|change plan/i;
    const button = page.getByRole('button', { name: actionName }).first();
    const link = page.getByRole('link', { name: actionName }).first();
    if (await button.isVisible()) {
      await button.click();
    } else {
      await link.click();
    }
  }

  await intervalOption.waitFor({ state: 'visible', timeout: 60_000 });
  await intervalOption.click();
  const selectButton = page.getByRole('button', { name: /^select$/i });
  if (await selectButton.isVisible()) await selectButton.click();

  const continueButton = page.getByRole('button', { name: /^continue$/i });
  await expect(continueButton).toBeEnabled();
  await continueButton.click();

  const confirmButton = page.getByRole('button', {
    name: /^(confirm|update subscription|apply changes)$/i,
  });
  try {
    await confirmButton.waitFor({ state: 'visible', timeout: 15_000 });
    await confirmButton.click();
  } catch {
    // Some Portal configurations apply the change from Continue directly.
  }
}

function expectBillingPeriodMatches(
  periodStart: string | number | null,
  periodEnd: string | number | null,
  subscription: Stripe.Subscription
) {
  expect(typeof subscription.current_period_start).toBe('number');
  expect(typeof subscription.current_period_end).toBe('number');
  expect(new Date(periodStart ?? 0).getTime()).toBe(
    subscription.current_period_start * 1000
  );
  expect(new Date(periodEnd ?? 0).getTime()).toBe(
    subscription.current_period_end * 1000
  );
}

async function fillStripeCheckout(
  page: Page,
  user: E2EUser,
  scenario: CheckoutScenario
): Promise<Locator> {
  await loginByForm(page, user);
  await page.goto('/pricing');
  await page.waitForLoadState('networkidle');

  if (scenario.interval === 'year') {
    await page.getByTestId('pricing-interval-year').click();
  }

  const planCard = page.getByTestId(`pricing-card-${scenario.planId}`);
  await planCard.getByRole('button').click();

  await page.waitForURL(/https:\/\/checkout\.stripe\.com\//, {
    timeout: 60_000,
  });
  const form = await stripePaymentForm(page);
  const cardNumberInput = form.getByRole('textbox', { name: CARD_NUMBER });
  if (!(await cardNumberInput.isVisible())) {
    // Card may be collapsed behind its payment method option.
    await form
      .getByRole('button', { name: /^card$/i })
      .first()
      .click();
  }
  await cardNumberInput.waitFor({ state: 'visible', timeout: 60_000 });
  const emailField = form.getByLabel(/email/i).first();
  if ((await emailField.count()) > 0 && (await emailField.isEditable())) {
    await emailField.fill(user.email);
  }

  const saveWithLink = form.locator('input[name="linkOptIn"]');
  if ((await saveWithLink.isVisible()) && (await saveWithLink.isChecked())) {
    await saveWithLink.uncheck();
  }

  const promotionCode =
    scenario.zeroCostPromotionCode ?? scenario.promotionCode;
  if (promotionCode) {
    await page
      .locator('input[name="promotionCode"]')
      .filter({ visible: true })
      .fill(promotionCode);
    await page
      .getByRole('button', { name: /^apply$/i })
      .filter({ visible: true })
      .click();
  }
  if (scenario.promotionCode) {
    // A partial discount keeps a non-zero total, so the card is still required.
    await expect(page.locator('input[name="promotionCode"]')).toBeHidden();
  }

  const submitButton = form.getByRole('button', { name: SUBMIT_BUTTON });
  if (scenario.zeroCostPromotionCode) {
    await expect(cardNumberInput).toBeHidden();

    return submitButton;
  }

  await fillStripeField(
    form,
    CARD_NUMBER,
    scenario.cardNumber ?? '4242424242424242'
  );
  await fillStripeField(form, /expiration|expiry/i, '1230');
  await fillStripeField(form, /security code|cvc/i, '123');

  const nameField = form
    .getByRole('textbox', { name: /cardholder name|name on card/i })
    .first();
  if ((await nameField.count()) > 0 && (await nameField.isEditable())) {
    await nameField.fill(user.name);
  }
  const postalField = form
    .getByRole('textbox', { name: /zip|postal/i })
    .first();
  if ((await postalField.count()) > 0 && (await postalField.isEditable())) {
    await postalField.fill('94107');
  }

  return submitButton;
}

async function completeStripeCheckout(
  page: Page,
  user: E2EUser,
  scenario: CheckoutScenario
): Promise<CheckoutArtifacts> {
  const payButton = await fillStripeCheckout(page, user, scenario);
  await payButton.click();
  await page.waitForURL(/\/settings\/billing/, { timeout: 120_000 });

  const customers = await stripe.customers.list({
    email: user.email,
    limit: 10,
  });
  expect(customers.data).toHaveLength(1);
  const customer = customers.data[0];
  if (!customer || ('deleted' in customer && customer.deleted)) {
    throw new Error(`Stripe customer was not found for ${user.email}`);
  }

  const artifacts: CheckoutArtifacts = {};

  if (scenario.interval) {
    const subscriptions = await stripe.subscriptions.list({
      customer: customer.id,
      status: 'all',
      limit: 10,
    });
    expect(subscriptions.data).toHaveLength(1);
    expect(subscriptions.data[0].items.data[0]?.price.id).toBe(
      scenario.expectedPriceId
    );
    artifacts.subscriptionId = subscriptions.data[0]?.id;
  } else {
    const sessions = await stripe.checkout.sessions.list({
      customer: customer.id,
      limit: 10,
      status: 'complete',
    });
    expect(sessions.data).toHaveLength(1);
    const lineItems = await stripe.checkout.sessions.listLineItems(
      sessions.data[0].id,
      { limit: 10 }
    );
    expect(lineItems.data[0]?.price?.id).toBe(scenario.expectedPriceId);
    artifacts.sessionId = sessions.data[0]?.id;
    const paymentIntent = sessions.data[0]?.payment_intent;
    if (typeof paymentIntent === 'string') {
      artifacts.paymentIntentId = paymentIntent;
    }
  }

  if (scenario.openPortal) {
    await page.getByTestId('customer-portal-button').click();
    await page.waitForURL(/https:\/\/billing\.stripe\.com\//, {
      timeout: 60_000,
    });
  }

  return artifacts;
}

async function waitForPaidSnapshot(request: APIRequestContext, email: string) {
  const state = await waitForE2EPayment(request, email, {
    paidOnly: true,
    predicate: (current) => current.latestPayment?.paid === true,
  });
  if (!state?.latestPayment) {
    throw new Error(`No paid Stripe payment row found for ${email}`);
  }
  expect(state.paymentCount).toBe(1);
  return state;
}

test.describe('Stripe sandbox payment flows', () => {
  const paidEmails = new Set<string>();
  let zeroCostCouponId: string | undefined;
  let zeroCostPromotionCodeId: string | undefined;
  let zeroCostPromotionCode: string | undefined;
  let partialCouponId: string | undefined;
  let partialPromotionCodeId: string | undefined;
  let partialPromotionCode: string | undefined;
  const subscriptionCouponIds: string[] = [];

  /** A single-use code for one subscription checkout, removed after the suite. */
  async function createSubscriptionPromotionCode(percentOff: number) {
    const suffix = `${Date.now().toString(36)}${subscriptionCouponIds.length}`;
    const coupon = await stripe.coupons.create({
      duration: 'once',
      name: `E2E subscription ${percentOff}% ${suffix}`,
      percent_off: percentOff,
    });
    subscriptionCouponIds.push(coupon.id);
    const promotionCode = await stripe.promotionCodes.create({
      code: `E2ESUB${percentOff}${suffix}`.toUpperCase(),
      coupon: coupon.id,
      max_redemptions: 1,
    });
    return promotionCode.code;
  }

  test.beforeAll(async ({ request }) => {
    await cleanupStripeE2ECustomers();
    await cleanupE2EUsers(request);

    const suffix = Date.now().toString(36).toUpperCase();
    const coupon = await stripe.coupons.create({
      duration: 'once',
      name: `E2E zero-cost ${suffix}`,
      percent_off: 100,
    });
    const promotionCode = await stripe.promotionCodes.create({
      code: `E2EZERO${suffix}`,
      coupon: coupon.id,
      max_redemptions: 1,
    });
    zeroCostCouponId = coupon.id;
    zeroCostPromotionCodeId = promotionCode.id;
    zeroCostPromotionCode = promotionCode.code;

    const partialCoupon = await stripe.coupons.create({
      duration: 'once',
      name: `E2E partial ${suffix}`,
      percent_off: 50,
    });
    const partialCode = await stripe.promotionCodes.create({
      code: `E2EHALF${suffix}`,
      coupon: partialCoupon.id,
      max_redemptions: 1,
    });
    partialCouponId = partialCoupon.id;
    partialPromotionCodeId = partialCode.id;
    partialPromotionCode = partialCode.code;
  });

  test.afterEach(async ({ request }) => {
    for (const email of paidEmails) {
      await waitForPaidPayment(request, email, { timeoutMs: 30_000 });
    }
    // Runs after failures too: no sandbox subscription may keep renewing.
    await cancelStripeSubscriptions(stripe, STRIPE_E2E_EMAIL);
    for (const email of paidEmails) {
      await waitForLocalCancellation(request, email);
    }
    paidEmails.clear();
    await cleanupE2EUsers(request);
  });

  test.afterAll(async () => {
    await cleanupStripeE2ECustomers();
    if (zeroCostPromotionCodeId) {
      await stripe.promotionCodes.update(zeroCostPromotionCodeId, {
        active: false,
      });
    }
    if (zeroCostCouponId) {
      await stripe.coupons.del(zeroCostCouponId);
    }
    if (partialPromotionCodeId) {
      await stripe.promotionCodes.update(partialPromotionCodeId, {
        active: false,
      });
    }
    if (partialCouponId) {
      await stripe.coupons.del(partialCouponId);
    }
    for (const id of subscriptionCouponIds) {
      await stripe.coupons.del(id).catch(() => undefined);
    }
  });

  test('changes a monthly subscription to yearly and back in Customer Portal', async ({
    page,
    request,
  }) => {
    await assertPortalPlanChangesEnabled();
    const user = await registerE2EUser(request, {
      email: `e2e-stripe-month-${Date.now()}@example.test`,
    });
    paidEmails.add(user.email);

    const monthlyPriceId = process.env.VITE_STRIPE_PRICE_PRO_MONTHLY ?? '';
    const yearlyPriceId = process.env.VITE_STRIPE_PRICE_PRO_YEARLY ?? '';
    const artifacts = await completeStripeCheckout(page, user, {
      planId: 'pro',
      expectedPriceId: monthlyPriceId,
      interval: 'month',
      openPortal: true,
    });
    if (!artifacts.subscriptionId) {
      throw new Error('Stripe subscription id was not returned');
    }

    const initial = await waitForPaidSnapshot(request, user.email);
    expect(initial.latestPayment).toMatchObject({
      interval: 'month',
      paid: true,
      priceId: monthlyPriceId,
      scene: 'subscription',
      status: 'active',
      type: 'subscription',
    });
    expect(initial.latestPayment?.periodEnd).not.toBeNull();

    await changeStripePortalInterval(page, 'Yearly');
    const yearlySubscription = await waitForStripeSubscriptionPrice(
      artifacts.subscriptionId,
      yearlyPriceId
    );
    const yearly = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
      predicate: (state) =>
        state.subscription?.priceId === yearlyPriceId &&
        state.subscription.interval === 'year',
    });
    expect(yearly?.subscription).toMatchObject({
      priceId: yearlyPriceId,
      interval: 'year',
    });
    expectBillingPeriodMatches(
      yearly?.subscription?.periodStart ?? null,
      yearly?.subscription?.periodEnd ?? null,
      yearlySubscription
    );

    await page.goto('/settings/billing');
    await page.getByTestId('customer-portal-button').click();
    await changeStripePortalInterval(page, 'Monthly');
    const monthlySubscription = await waitForStripeSubscriptionPrice(
      artifacts.subscriptionId,
      monthlyPriceId
    );
    const monthly = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
      predicate: (state) =>
        state.subscription?.priceId === monthlyPriceId &&
        state.subscription.interval === 'month',
    });
    expect(monthly?.subscription).toMatchObject({
      priceId: monthlyPriceId,
      interval: 'month',
    });
    expectBillingPeriodMatches(
      monthly?.subscription?.periodStart ?? null,
      monthly?.subscription?.periodEnd ?? null,
      monthlySubscription
    );
  });

  test('completes a yearly subscription', async ({ page, request }) => {
    const user = await registerE2EUser(request, {
      email: `e2e-stripe-year-${Date.now()}@example.test`,
    });
    paidEmails.add(user.email);

    await completeStripeCheckout(page, user, {
      planId: 'pro',
      expectedPriceId: process.env.VITE_STRIPE_PRICE_PRO_YEARLY ?? '',
      interval: 'year',
    });
    const state = await waitForPaidSnapshot(request, user.email);
    expect(state.latestPayment).toMatchObject({
      interval: 'year',
      paid: true,
      priceId: process.env.VITE_STRIPE_PRICE_PRO_YEARLY,
      scene: 'subscription',
      status: 'active',
      type: 'subscription',
    });
    expect(state.latestPayment?.periodEnd).not.toBeNull();
  });

  test('completes a one-time lifetime payment', async ({ page, request }) => {
    const user = await registerE2EUser(request, {
      email: `e2e-stripe-lifetime-${Date.now()}@example.test`,
    });
    paidEmails.add(user.email);

    const artifacts = await completeStripeCheckout(page, user, {
      planId: 'lifetime',
      expectedPriceId: process.env.VITE_STRIPE_PRICE_LIFETIME ?? '',
    });
    const state = await waitForPaidSnapshot(request, user.email);
    expect(state.latestPayment).toMatchObject({
      paid: true,
      priceId: process.env.VITE_STRIPE_PRICE_LIFETIME,
      scene: 'lifetime',
      status: 'completed',
      type: 'one_time',
    });
    expect(state.latestPayment?.sessionId).toBe(artifacts.sessionId);
  });

  test('completes a zero-cost lifetime payment without a PaymentIntent', async ({
    page,
    request,
  }) => {
    if (!zeroCostPromotionCode) {
      throw new Error('Stripe zero-cost promotion code was not created');
    }
    const user = await registerE2EUser(request, {
      email: `e2e-stripe-zero-${Date.now()}@example.test`,
    });
    paidEmails.add(user.email);

    const artifacts = await completeStripeCheckout(page, user, {
      planId: 'lifetime',
      expectedPriceId: process.env.VITE_STRIPE_PRICE_LIFETIME ?? '',
      zeroCostPromotionCode,
    });
    if (!artifacts.sessionId) {
      throw new Error('Stripe zero-cost session id was not returned');
    }

    const session = await stripe.checkout.sessions.retrieve(
      artifacts.sessionId
    );
    expect(session).toMatchObject({
      amount_total: 0,
      payment_intent: null,
      payment_status: 'paid',
    });
    if (typeof session.invoice !== 'string') {
      throw new Error('Stripe zero-cost invoice id was not returned');
    }
    const invoice = await stripe.invoices.retrieve(session.invoice);
    expect(invoice).toMatchObject({
      amount_paid: 0,
      payment_intent: null,
    });

    const state = await waitForPaidSnapshot(request, user.email);
    expect(state.latestPayment).toMatchObject({
      invoiceId: session.invoice,
      paid: true,
      priceId: process.env.VITE_STRIPE_PRICE_LIFETIME,
      scene: 'lifetime',
      sessionId: artifacts.sessionId,
      status: 'completed',
      type: 'one_time',
    });
  });

  test('completes a partially discounted lifetime payment', async ({
    page,
    request,
  }) => {
    if (!partialPromotionCode) {
      throw new Error('Stripe partial promotion code was not created');
    }
    const user = await registerE2EUser(request, {
      email: `e2e-stripe-half-${Date.now()}@example.test`,
    });
    paidEmails.add(user.email);

    const artifacts = await completeStripeCheckout(page, user, {
      planId: 'lifetime',
      expectedPriceId: process.env.VITE_STRIPE_PRICE_LIFETIME ?? '',
      promotionCode: partialPromotionCode,
    });
    if (!artifacts.sessionId) {
      throw new Error('Stripe discounted session id was not returned');
    }
    const session = await stripe.checkout.sessions.retrieve(
      artifacts.sessionId
    );
    expect(session.payment_status).toBe('paid');
    expect(session.amount_total).toBeGreaterThan(0);
    expect(session.amount_total).toBeLessThan(session.amount_subtotal ?? 0);

    const state = await waitForPaidSnapshot(request, user.email);
    expect(state.latestPayment).toMatchObject({
      paid: true,
      priceId: process.env.VITE_STRIPE_PRICE_LIFETIME,
      scene: 'lifetime',
      sessionId: artifacts.sessionId,
      status: 'completed',
      type: 'one_time',
    });
  });

  for (const percentOff of [100, 50]) {
    test(`completes a monthly subscription with a ${percentOff}% first-period discount`, async ({
      page,
      request,
    }) => {
      const promotionCode = await createSubscriptionPromotionCode(percentOff);
      const user = await registerE2EUser(request, {
        email: `e2e-stripe-sub${percentOff}-${Date.now()}@example.test`,
      });
      paidEmails.add(user.email);

      const artifacts = await completeStripeCheckout(page, user, {
        planId: 'pro',
        expectedPriceId: process.env.VITE_STRIPE_PRICE_PRO_MONTHLY ?? '',
        interval: 'month',
        promotionCode,
      });
      if (!artifacts.subscriptionId) {
        throw new Error('Stripe discounted subscription was not returned');
      }
      const subscription = await stripe.subscriptions.retrieve(
        artifacts.subscriptionId,
        { expand: ['latest_invoice'] }
      );
      const invoice = subscription.latest_invoice as Stripe.Invoice;
      expect(invoice.status).toBe('paid');
      if (percentOff === 100) {
        expect(invoice.amount_paid).toBe(0);
      } else {
        expect(invoice.amount_paid).toBeGreaterThan(0);
        expect(invoice.amount_paid).toBeLessThan(invoice.subtotal);
      }

      const state = await waitForPaidSnapshot(request, user.email);
      expect(state.latestPayment).toMatchObject({
        interval: 'month',
        paid: true,
        priceId: process.env.VITE_STRIPE_PRICE_PRO_MONTHLY,
        scene: 'subscription',
        status: 'active',
        subscriptionId: artifacts.subscriptionId,
        type: 'subscription',
      });
    });
  }

  test('rejects a declined card without creating a paid payment row', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request, {
      email: `e2e-stripe-declined-${Date.now()}@example.test`,
    });

    const payButton = await fillStripeCheckout(page, user, {
      planId: 'pro',
      expectedPriceId: process.env.VITE_STRIPE_PRICE_PRO_MONTHLY ?? '',
      interval: 'month',
      cardNumber: '4000000000009995',
    });
    const declinedResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.hostname === 'api.stripe.com' &&
        url.pathname.endsWith('/confirm') &&
        response.request().method() === 'POST'
      );
    });
    await payButton.click();
    const response = await declinedResponse;
    expect(response.status()).toBe(402);
    expect(await response.json()).toMatchObject({
      error: { code: 'card_declined', decline_code: 'insufficient_funds' },
    });

    const state = await waitForE2EPayment(request, user.email, {
      timeoutMs: 10_000,
    });
    expect(state?.paymentCount ?? 0).toBe(0);
  });

  test('persists subscription cancellation and deletion webhook state', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request, {
      email: `e2e-stripe-cancel-${Date.now()}@example.test`,
    });
    paidEmails.add(user.email);

    const artifacts = await completeStripeCheckout(page, user, {
      planId: 'pro',
      expectedPriceId: process.env.VITE_STRIPE_PRICE_PRO_MONTHLY ?? '',
      interval: 'month',
    });
    if (!artifacts.subscriptionId) {
      throw new Error('Stripe subscription id was not returned');
    }

    await stripe.subscriptions.update(artifacts.subscriptionId, {
      cancel_at_period_end: true,
    });
    const scheduled = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
      predicate: (state) => state.subscription?.cancelAtPeriodEnd === true,
    });
    expect(scheduled?.subscription).toMatchObject({
      cancelAtPeriodEnd: true,
      status: 'active',
    });

    await stripe.subscriptions.cancel(artifacts.subscriptionId);
    const canceled = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
      predicate: (state) => state.subscription?.status === 'canceled',
    });
    expect(canceled?.subscription?.status).toBe('canceled');
  });

  test('revokes lifetime access after a full Stripe refund', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request, {
      email: `e2e-stripe-refund-${Date.now()}@example.test`,
    });
    paidEmails.add(user.email);

    const artifacts = await completeStripeCheckout(page, user, {
      planId: 'lifetime',
      expectedPriceId: process.env.VITE_STRIPE_PRICE_LIFETIME ?? '',
    });
    if (!artifacts.sessionId) {
      throw new Error('Stripe lifetime session id was not returned');
    }

    const session = await stripe.checkout.sessions.retrieve(
      artifacts.sessionId
    );
    const paymentIntentId =
      artifacts.paymentIntentId ??
      (typeof session.payment_intent === 'string'
        ? session.payment_intent
        : undefined);
    if (!paymentIntentId) {
      throw new Error('Stripe payment intent id was not returned');
    }

    await stripe.refunds.create({ payment_intent: paymentIntentId });
    paidEmails.delete(user.email);
    const refunded = await waitForE2EPayment(request, user.email, {
      predicate: (state) => state.latestPayment?.paid === false,
    });
    expect(refunded?.paymentCount).toBe(1);
    expect(refunded?.latestPayment).toMatchObject({
      paid: false,
      scene: 'lifetime',
      status: 'canceled',
      type: 'one_time',
    });
  });
});
