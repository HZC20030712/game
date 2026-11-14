import { expect, test } from '@playwright/test';
import {
  CouponDiscountType,
  CouponDuration,
  WaffoPancake,
} from '@waffo/pancake-ts';
import { createMerchantRefund } from './merchant-api';
import { E2E_TEST_SECRET } from '../fixtures/test-data';
import { WAFFO_SUBSCRIPTION_QUERY } from '../../../src/payment/waffo-query';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
  waitForE2EPayment,
  waitForPaidPayment,
  waitForSubscription,
} from '../fixtures/auth';
import {
  cancelWaffoSubscriptions,
  E2E_BUYER_EMAIL,
  waitForLocalCancellation,
} from '../fixtures/payment-subscriptions';

const client = new WaffoPancake({
  merchantId: process.env.WAFFO_MERCHANT_ID!,
  privateKey: process.env.WAFFO_PRIVATE_KEY!,
});

async function currentSubscriptionStatus(orderId: string | null | undefined) {
  if (!orderId) throw new Error('Missing paid Waffo subscription');
  const result = await client.graphql.query<{
    subscriptionOrder: { id: string; status: string } | null;
  }>({ query: WAFFO_SUBSCRIPTION_QUERY, variables: { id: orderId } });
  expect(result.errors ?? []).toEqual([]);
  expect(result.data?.subscriptionOrder?.id).toBe(orderId);
  const status = result.data?.subscriptionOrder?.status;
  expect(['active', 'trialing']).toContain(status);
  return status;
}

type DiscountKind = 'zero' | 'half';

async function waffoStoreId() {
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

test.describe('Waffo sandbox payment', () => {
  let currentUserEmail: string | null = null;
  let expectPaidAtCleanup = true;
  const couponIds: string[] = [];

  /** One single-use code per checkout, removed after the suite. */
  async function createPromotionCode(kind: DiscountKind) {
    const suffix =
      `${Date.now().toString(36)}${couponIds.length}`.toUpperCase();
    const { coupon } = await client.coupons.create({
      storeId: await waffoStoreId(),
      name: `E2E ${kind} ${suffix}`,
      code: `E2E${kind.toUpperCase()}${suffix}`,
      discount: {
        type: CouponDiscountType.Percentage,
        percentOff: kind === 'zero' ? 100 : 50,
      },
      duration: CouponDuration.Once,
      maxRedemptions: 1,
    });
    couponIds.push(coupon.id);
    return coupon.code;
  }

  test.beforeAll(async () => {
    // Leftovers from interrupted runs would keep renewing.
    await cancelWaffoSubscriptions(client, E2E_BUYER_EMAIL);
  });

  test.afterAll(async () => {
    await cancelWaffoSubscriptions(client, E2E_BUYER_EMAIL);
    for (const id of couponIds) {
      await client.coupons.deactivate({ id }).catch(() => undefined);
    }
  });

  test.beforeEach(async ({ request }) => {
    currentUserEmail = null;
    expectPaidAtCleanup = true;
    await cleanupE2EUsers(request);
  });

  test.afterEach(async ({ request }) => {
    // Waffo delivers the success webhook asynchronously. Poll the E2E API
    // for the paid payment row instead of sleeping a fixed interval — if
    // the webhook is late, cleanup would otherwise remove the user first
    // and leave an orphan payment row polluting the local DB.
    if (currentUserEmail && expectPaidAtCleanup) {
      await waitForPaidPayment(request, currentUserEmail, {
        timeoutMs: 30_000,
      });
    }
    if (currentUserEmail) {
      // Runs after failures too. Waffo ends an active subscription at the
      // period end; `canceling` never renews or charges again.
      await cancelWaffoSubscriptions(client, currentUserEmail);
      await waitForLocalCancellation(request, currentUserEmail);
    }
    await cleanupE2EUsers(request);
  });

  async function completeHostedCheckout(
    page: import('@playwright/test').Page,
    options: {
      paymentButton: string;
      baseURL: string;
      planChange?: boolean;
      promotionCode?: string;
    }
  ) {
    const billingUrl = `${options.baseURL.replace(/\/$/, '')}/settings/billing`;
    await page.waitForURL(/https:\/\/.*\.waffo\.(ai|com)\//, {
      timeout: 30_000,
    });
    // The sandbox renders enabled inputs before its payment WebSocket opens.
    // Submitting then throws InvalidStateError and leaves the order unpaid.
    // Observe the hosted cashier's connection signal before entering card data.
    const cashierReady = page
      .waitForEvent('console', {
        predicate: (message) => /^ws connected:/.test(message.text()),
        timeout: 60_000,
      })
      .then(
        () => true,
        () => false
      );
    if (options.promotionCode) {
      await page.getByRole('button', { name: 'Add promotion code' }).click();
      const codeInput = page.getByRole('textbox', { name: 'Promotion code' });
      await codeInput.pressSequentially(options.promotionCode);
      await page
        .getByRole('button', { name: 'Apply', exact: true })
        .filter({ visible: true })
        .click();
      await expect(codeInput).toBeHidden({ timeout: 30_000 });
    }
    await page
      .getByRole('button', {
        name: options.planChange ? /Confirm|Continue/i : /Continue/i,
      })
      .first()
      .click();
    const cardMethod = page.getByRole('button', {
      name: 'Credit/Debit Card',
    });
    await cardMethod.click();
    const cardNumber = page.locator('input[autocomplete="cc-number"]');
    const savedCardCvv = page.getByRole('textbox', {
      name: 'CVV',
      exact: true,
    });
    await cardNumber
      .or(savedCardCvv)
      .filter({ visible: true })
      .first()
      .waitFor({
        state: 'visible',
        timeout: 30_000,
      });
    // Waffo also serves cashier-sandbox.waffo.com, which does not use this
    // WebSocket transport. Only the checkout-sandbox variant emits the signal.
    if (new URL(page.url()).hostname === 'checkout-sandbox.waffo.com') {
      expect(await cashierReady, 'Hosted payment connection is ready').toBe(
        true
      );
    }
    if (await cardNumber.isVisible()) {
      // Hosted field updates can replace inputs; settle each blur before
      // filling the next value.
      for (const [autocomplete, value] of [
        ['cc-number', '2226 9000 0000 0110'],
        ['cc-exp', '12/29'],
        ['cc-csc', '123'],
        ['cc-name', 'TEST USER'],
      ]) {
        const field = page.locator(`input[autocomplete="${autocomplete}"]`);
        await field.fill(value);
        await field.press('Tab');
        await page.waitForLoadState('networkidle');
        await expect(field).toHaveValue(value, { timeout: 10_000 });
      }
    } else {
      // A plan change may offer the card saved during the first purchase.
      await savedCardCvv.fill('123');
      await savedCardCvv.press('Tab');
      await page.waitForLoadState('networkidle');
      await expect(savedCardCvv).toHaveValue('123');
    }
    const terms = page.getByRole('checkbox', {
      name: /By clicking Pay/i,
    });
    if (await terms.isVisible().catch(() => false)) {
      await terms.check();
      await expect(terms).toBeChecked();
    }
    if (await cardNumber.isVisible()) {
      expect(
        await cardNumber.evaluate(
          (input: HTMLInputElement) => input.form?.checkValidity() ?? false
        )
      ).toBe(true);
    }
    const payButton = page.getByRole('button', {
      name: options.paymentButton,
      exact: true,
    });
    await expect(payButton).toBeEnabled();
    await payButton.click();
    const doneLink = page.getByRole('link', { name: 'Done', exact: true });
    // Hosted checkouts return with the order-scoped reference, which the
    // payment page polls until the webhook-backed row exists.
    await expect(doneLink).toHaveAttribute(
      'href',
      /\/settings\/payment\?checkout_id=.*callback=/,
      { timeout: 240_000 }
    );
    const returnUrl = await doneLink.getAttribute('href');
    const checkoutReference = new URL(
      returnUrl ?? '',
      options.baseURL
    ).searchParams.get('checkout_id');
    if (!checkoutReference) {
      throw new Error('Waffo return URL is missing checkout_id');
    }
    await doneLink.click();
    await page.waitForURL(billingUrl, {
      timeout: 60_000,
    });
    return checkoutReference;
  }

  test('monthly subscription pays and schedules cancellation', async ({
    page,
    request,
    baseURL,
  }) => {
    const user = await registerE2EUser(request);
    currentUserEmail = user.email;
    await loginByForm(page, user);

    await page.goto('/pricing');
    await page.waitForTimeout(1500);

    await page.getByTestId('pricing-card-pro').getByRole('button').click();

    const checkoutReference = await completeHostedCheckout(page, {
      paymentButton: 'Subscribe',
      baseURL: baseURL ?? 'http://localhost:3018',
    });
    const state = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
      predicate: (current) => current.subscription?.interval === 'month',
    });
    expect(state?.latestPayment).toMatchObject({
      interval: 'month',
      paid: true,
      scene: 'subscription',
      status: await currentSubscriptionStatus(
        state?.subscription?.subscriptionId
      ),
      sessionId: checkoutReference,
    });
    const subscriptionId = state?.subscription?.subscriptionId;
    if (!subscriptionId) throw new Error('Missing paid Waffo subscription');
    const canceled = await client.orders.cancelSubscription({
      orderId: subscriptionId,
    });
    expect(canceled).toMatchObject({
      orderId: subscriptionId,
      status: 'canceling',
    });
    const scheduled = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
      predicate: (current) => current.subscription?.cancelAtPeriodEnd === true,
    });
    expect(scheduled?.subscription).toMatchObject({
      subscriptionId,
      status: 'active',
      cancelAtPeriodEnd: true,
    });
  });

  test('yearly subscription pays and returns to Billing', async ({
    page,
    request,
    baseURL,
  }) => {
    const user = await registerE2EUser(request);
    currentUserEmail = user.email;
    await loginByForm(page, user);
    await page.goto('/pricing');
    await page.waitForTimeout(1_500);
    await page.getByTestId('pricing-interval-year').click();
    await page.getByTestId('pricing-card-pro').getByRole('button').click();
    const checkoutReference = await completeHostedCheckout(page, {
      paymentButton: 'Subscribe',
      baseURL: baseURL ?? 'http://localhost:3018',
    });
    const state = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
      predicate: (current) => current.subscription?.interval === 'year',
    });
    expect(state?.latestPayment).toMatchObject({
      interval: 'year',
      paid: true,
      scene: 'subscription',
      status: await currentSubscriptionStatus(
        state?.subscription?.subscriptionId
      ),
      sessionId: checkoutReference,
    });
  });

  test('lifetime purchase pays and returns to Billing', async ({
    page,
    request,
    baseURL,
  }) => {
    const user = await registerE2EUser(request);
    currentUserEmail = user.email;
    await loginByForm(page, user);
    await page.goto('/pricing');
    await page.getByTestId('pricing-card-lifetime').getByRole('button').click();
    const checkoutReference = await completeHostedCheckout(page, {
      paymentButton: 'Pay',
      baseURL: baseURL ?? 'http://localhost:3018',
    });
    const state = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
      predicate: (current) => current.latestPayment?.scene === 'lifetime',
    });
    expect(state?.latestPayment).toMatchObject({
      paid: true,
      scene: 'lifetime',
      status: 'completed',
      type: 'one_time',
      sessionId: checkoutReference,
    });
  });

  for (const kind of ['zero', 'half'] as const) {
    test(`${kind === 'zero' ? 'zero-cost' : 'partially discounted'} lifetime purchase is paid`, async ({
      page,
      request,
      baseURL,
    }) => {
      const promotionCode = await createPromotionCode(kind);
      const user = await registerE2EUser(request);
      currentUserEmail = user.email;
      await loginByForm(page, user);
      await page.goto('/pricing');
      await page
        .getByTestId('pricing-card-lifetime')
        .getByRole('button')
        .click();
      const checkoutReference = await completeHostedCheckout(page, {
        paymentButton: 'Pay',
        baseURL: baseURL ?? 'http://localhost:3018',
        promotionCode,
      });
      const state = await waitForE2EPayment(request, user.email, {
        paidOnly: true,
        predicate: (current) => current.latestPayment?.scene === 'lifetime',
      });
      expect(state?.latestPayment).toMatchObject({
        paid: true,
        scene: 'lifetime',
        status: 'completed',
        type: 'one_time',
        sessionId: checkoutReference,
      });
    });

    test(`${kind === 'zero' ? 'zero-cost first period' : 'partially discounted'} monthly subscription is paid`, async ({
      page,
      request,
      baseURL,
    }) => {
      const promotionCode = await createPromotionCode(kind);
      const user = await registerE2EUser(request);
      currentUserEmail = user.email;
      await loginByForm(page, user);
      await page.goto('/pricing');
      await page.waitForTimeout(1_500);
      await page.getByTestId('pricing-card-pro').getByRole('button').click();
      const checkoutReference = await completeHostedCheckout(page, {
        paymentButton: 'Subscribe',
        baseURL: baseURL ?? 'http://localhost:3018',
        promotionCode,
      });
      const state = await waitForE2EPayment(request, user.email, {
        paidOnly: true,
        predicate: (current) => current.subscription?.interval === 'month',
      });
      expect(state?.latestPayment).toMatchObject({
        interval: 'month',
        paid: true,
        scene: 'subscription',
        status: await currentSubscriptionStatus(
          state?.subscription?.subscriptionId
        ),
        sessionId: checkoutReference,
      });
    });
  }

  test('full merchant refund revokes Lifetime access after provider confirmation', async ({
    page,
    request,
    baseURL,
  }) => {
    // A verified sandbox refund took 23 minutes to execute. Keep the callback
    // and local user alive until the provider's asynchronous job completes.
    test.setTimeout(40 * 60_000);
    const user = await registerE2EUser(request);
    currentUserEmail = user.email;
    await loginByForm(page, user);
    await page.goto('/pricing');
    await page.getByTestId('pricing-card-lifetime').getByRole('button').click();
    await completeHostedCheckout(page, {
      paymentButton: 'Pay',
      baseURL: baseURL ?? 'http://localhost:3018',
    });
    const paid = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
    });
    const orderId = paid?.latestPayment?.id;
    if (!orderId) throw new Error('Missing paid Waffo order');
    type PaidOrder = {
      onetimeOrder: {
        testMode: boolean;
        currency: string;
        payments: {
          id: string;
          status: string;
          amount: { display: string; currency: string };
          pspPaymentId: string | null;
          refundStatus: string;
          isFullyRefunded: boolean;
        }[];
      };
    };
    async function readOrder() {
      const result = await client.graphql.query<PaidOrder>({
        query: `query ($id: String!) {
          onetimeOrder(id: $id) {
            testMode currency
            payments { id status amount { display currency } pspPaymentId refundStatus isFullyRefunded }
          }
        }`,
        variables: { id: orderId },
      });
      expect(result.errors ?? []).toEqual([]);
      expect(result.data?.onetimeOrder.testMode).toBe(true);
      return result.data!.onetimeOrder;
    }
    await expect
      .poll(
        async () =>
          (await readOrder()).payments.some(
            (payment) =>
              payment.status === 'succeeded' && Boolean(payment.pspPaymentId)
          ),
        { timeout: 90_000 }
      )
      .toBe(true);
    const order = await readOrder();
    const payment = order.payments.find((item) => item.status === 'succeeded')!;
    expectPaidAtCleanup = false;
    const ticket = await createMerchantRefund({
      paymentId: payment.id,
      reason: 'Automated sandbox full refund verification',
      requestedAmount: {
        amount: payment.amount.display,
        currency: payment.amount.currency,
      },
      refundTicketMerchantExternalId: `e2e-refund-${crypto.randomUUID()}`,
    });
    await test.info().attach('waffo-refund-identifiers.json', {
      body: JSON.stringify({ orderId, paymentId: payment.id, ticket }),
      contentType: 'application/json',
    });
    expect(['processing', 'succeeded']).toContain(ticket.status);
    await expect
      .poll(
        async () => {
          const latest = await readOrder().catch((error: unknown) => {
            // Only retry this observed transport failure on the read path.
            // Schema/API errors still fail immediately; the outer poll keeps
            // the original deadline and never submits another refund.
            if (
              error instanceof TypeError &&
              error.message === 'fetch failed' &&
              error.cause instanceof Error &&
              'code' in error.cause &&
              error.cause.code === 'UND_ERR_CONNECT_TIMEOUT'
            ) {
              test.info().annotations.push({
                type: 'refund-query-retry',
                description: 'Read-only query hit UND_ERR_CONNECT_TIMEOUT',
              });
              return null;
            }
            throw error;
          });
          if (!latest) return { status: 'query_timeout', full: false };
          const current = latest.payments.find(
            (item) => item.id === payment.id
          );
          return {
            status: current?.refundStatus,
            full: current?.isFullyRefunded,
          };
        },
        { timeout: 35 * 60_000, intervals: [10_000, 30_000] }
      )
      .toEqual({ status: 'refunded', full: true });
    const revoked = await waitForE2EPayment(request, user.email, {
      timeoutMs: 90_000,
      predicate: (state) => state.latestPayment?.paid === false,
    });
    expect(revoked?.paymentCount).toBe(1);
    expect(revoked?.latestPayment).toMatchObject({
      id: orderId,
      paid: false,
      // Refunds revoke access without rewriting the original order status.
      status: 'completed',
      scene: 'lifetime',
    });
    const access = await request.get('/api/e2e/users', {
      params: { email: user.email, paid: 'true' },
      headers: { 'x-e2e-secret': E2E_TEST_SECRET },
    });
    expect(access.ok()).toBe(true);
    expect((await access.json()).paymentCount).toBe(0);
  });

  test('immediate plan changes replace monthly and yearly subscriptions', async ({
    page,
    request,
    baseURL,
  }) => {
    const user = await registerE2EUser(request);
    currentUserEmail = user.email;
    await loginByForm(page, user);
    const identityResponse = await request.get('/api/e2e/users', {
      params: { email: user.email },
      headers: { 'x-e2e-secret': E2E_TEST_SECRET },
    });
    expect(identityResponse.ok()).toBe(true);
    const { user: identity } = await identityResponse.json();
    const origin = baseURL ?? 'http://localhost:3018';
    const monthly = process.env.VITE_WAFFO_PRODUCT_PRO_MONTHLY!;
    const yearly = process.env.VITE_WAFFO_PRODUCT_PRO_YEARLY!;
    const paymentReference = crypto.randomUUID();
    const successUrl = (reference: string) =>
      `${origin}/settings/payment?checkout_id=${reference}&callback=%2Fsettings%2Fbilling`;
    // Trials cannot change plan. Create only this fixture without a trial;
    // keep the configured products and normal application behavior unchanged.
    const initial = await client.checkout.authenticated.create({
      buyerIdentity: identity.id,
      buyerEmail: user.email,
      productId: monthly,
      currency: 'USD',
      withTrial: false,
      language: 'en' as const,
      metadata: { userId: identity.id, planId: 'pro', paymentReference },
      orderMerchantExternalId: paymentReference,
      successUrl: successUrl(paymentReference),
    });
    await page.goto(initial.checkoutUrl);
    await completeHostedCheckout(page, {
      paymentButton: 'Subscribe',
      baseURL: origin,
    });
    const paid = await waitForE2EPayment(request, user.email, {
      paidOnly: true,
    });
    let orderId = paid?.subscription?.subscriptionId;
    if (!orderId) throw new Error('Missing active Waffo subscription');
    expect(await currentSubscriptionStatus(orderId)).toBe('active');

    for (const [productId, interval] of [
      [yearly, 'year'],
      [monthly, 'month'],
    ]) {
      const reference = crypto.randomUUID();
      // These official fields are newer than the installed SDK's types.
      // createSession forwards the request unchanged to checkout/create-session.
      const changeRequest = {
        originOrderId: orderId,
        productId,
        currency: 'USD',
        changeTiming: 'immediate',
        // Waffo requires explicit merchant pricing for an immediate downgrade.
        ...(interval === 'month' ? { changeAmount: '1.00' } : {}),
        withTrial: false,
        language: 'en' as const,
        successUrl: successUrl(reference),
        metadata: {
          userId: identity.id,
          planId: 'pro',
          paymentReference: reference,
        },
        orderMerchantExternalId: reference,
      };
      const change = await client.checkout.createSession(changeRequest);
      const { token } = await client.auth.issueSessionToken({
        productId,
        buyerIdentity: identity.id,
      });
      const changeUrl = new URL(change.checkoutUrl);
      changeUrl.searchParams.set('test', 'true');
      changeUrl.hash = `token=${token}`;
      await page.goto(changeUrl.toString());
      await completeHostedCheckout(page, {
        paymentButton: 'Subscribe',
        baseURL: origin,
        planChange: true,
      });
      const switched = await waitForE2EPayment(request, user.email, {
        paidOnly: true,
        timeoutMs: 90_000,
        predicate: (state) =>
          state.subscription?.priceId === productId &&
          state.subscription?.subscriptionId !== orderId,
      });
      expect(switched?.paymentCount).toBe(1);
      expect(switched?.subscription).toMatchObject({
        priceId: productId,
        interval,
        status: 'active',
        paid: true,
      });
      const replacementId = switched?.subscription?.subscriptionId;
      const remote = await client.graphql.query<{
        previous: {
          status: string;
          supersededByOrderId: string;
          testMode: boolean;
        };
        replacement: {
          status: string;
          changeOriginOrderId: string;
          testMode: boolean;
          currentPeriodStart: string;
          currentPeriodEnd: string;
        };
      }>({
        query: `query ($old: String!, $next: String!) {
          previous: subscriptionOrder(id: $old) { status supersededByOrderId testMode }
          replacement: subscriptionOrder(id: $next) {
            status changeOriginOrderId testMode currentPeriodStart currentPeriodEnd
          }
        }`,
        variables: { old: orderId, next: replacementId },
      });
      expect(remote.errors ?? []).toEqual([]);
      expect(remote.data?.previous).toMatchObject({
        supersededByOrderId: replacementId,
        testMode: true,
      });
      expect(['canceled', 'closed']).toContain(remote.data?.previous.status);
      expect(remote.data?.replacement).toMatchObject({
        status: 'active',
        changeOriginOrderId: orderId,
        testMode: true,
      });
      for (const period of ['periodStart', 'periodEnd'] as const) {
        const local = switched?.subscription?.[period];
        const remotePeriod =
          period === 'periodStart'
            ? remote.data?.replacement.currentPeriodStart
            : remote.data?.replacement.currentPeriodEnd;
        expect(local).not.toBeNull();
        expect(new Date(local!).getTime()).toBe(Date.parse(remotePeriod!));
      }
      orderId = replacementId!;
    }
    await client.orders.cancelSubscription({ orderId });
  });

  test('payment callback does not duplicate initial subscription state', async ({
    page,
    request,
    baseURL,
  }) => {
    const user = await registerE2EUser(request);
    currentUserEmail = user.email;
    await loginByForm(page, user);

    await page.goto('/pricing');
    await page.waitForTimeout(1_500);

    await page.getByTestId('pricing-card-pro').getByRole('button').click();

    await completeHostedCheckout(page, {
      paymentButton: 'Subscribe',
      baseURL: baseURL ?? 'http://localhost:3018',
    });

    // Waffo also delivers the pure `subscription.payment_succeeded` payment
    // event. It must not overwrite the lifecycle state written by
    // `subscription.activated` or create a duplicate payment row.
    const first = await waitForSubscription(request, user.email, {
      timeoutMs: 30_000,
    });
    expect(first).not.toBeNull();
    expect(first!.paymentCount).toBe(1);
    expect(first!.subscription).toMatchObject({
      status: await currentSubscriptionStatus(
        first?.subscription?.subscriptionId
      ),
      cancelAtPeriodEnd: false,
      interval: 'month',
    });
    expect(first!.subscription!.periodEnd).not.toBeNull();

    // Give a late payment event time to land, then re-verify no regression.
    await page.waitForTimeout(5_000);
    const settled = await waitForSubscription(request, user.email, {
      timeoutMs: 10_000,
    });
    expect(settled).not.toBeNull();
    expect(settled!.paymentCount).toBe(1);
    expect(settled!.subscription?.status).toBe(first!.subscription?.status);
    expect(settled!.subscription?.cancelAtPeriodEnd).toBe(false);
  });
});

test('live GraphQL subscription contract matches the webhook query', async () => {
  const result = await client.graphql.query({
    query: WAFFO_SUBSCRIPTION_QUERY,
    variables: {
      id: `ORD_${crypto.randomUUID().replaceAll('-', '').slice(0, 22)}`,
    },
  });
  expect(result.errors ?? []).toEqual([]);
  expect(result.data).toEqual({ subscriptionOrder: null });
  const schema = await client.graphql.query<{
    __type: { enumValues: Array<{ name: string }> };
    subscriptionStatus: { enumValues: Array<{ name: string }> };
  }>({
    query: `{
      __type(name: "PaymentRefundStatus") { enumValues { name } }
      subscriptionStatus: __type(name: "SubscriptionOrderStatus") {
        enumValues { name }
      }
    }`,
  });
  expect(schema.errors ?? []).toEqual([]);
  expect(
    schema.data?.__type.enumValues.map((value) => value.name).sort()
  ).toEqual(['failed', 'none', 'pending', 'refunded']);
  expect(
    schema.data?.subscriptionStatus.enumValues.map((value) => value.name).sort()
  ).toEqual([
    'active',
    'canceled',
    'canceling',
    'closed',
    'expired',
    'past_due',
    'pending',
    'trialing',
  ]);
});
