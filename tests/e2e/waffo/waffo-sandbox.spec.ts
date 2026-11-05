import { expect, test } from '@playwright/test';
import { WaffoPancake } from '@waffo/pancake-ts';
import { WAFFO_SUBSCRIPTION_QUERY } from '../../../src/payment/waffo-subscription';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
  waitForE2EPayment,
  waitForPaidPayment,
  waitForSubscription,
} from '../fixtures/auth';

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

test.describe('Waffo sandbox payment', () => {
  let currentUserEmail: string | null = null;

  test.beforeEach(async ({ request }) => {
    currentUserEmail = null;
    await cleanupE2EUsers(request);
  });

  test.afterEach(async ({ request }) => {
    // Waffo delivers the success webhook asynchronously. Poll the E2E API
    // for the paid payment row instead of sleeping a fixed interval — if
    // the webhook is late, cleanup would otherwise remove the user first
    // and leave an orphan payment row polluting the local DB.
    if (currentUserEmail) {
      await waitForPaidPayment(request, currentUserEmail, {
        timeoutMs: 30_000,
      });
    }
    await cleanupE2EUsers(request);
  });

  async function completeHostedCheckout(
    page: import('@playwright/test').Page,
    options: {
      paymentButton: string;
      baseURL: string;
    }
  ) {
    const billingUrl = `${options.baseURL.replace(/\/$/, '')}/settings/billing`;
    await page.waitForURL(/https:\/\/.*\.waffo\.(ai|com)\//, {
      timeout: 30_000,
    });
    await page.getByRole('button', { name: /Continue/i }).click();
    const cardMethod = page.getByRole('button', {
      name: 'Credit/Debit Card',
    });
    await cardMethod.click();
    const cardNumber = page.locator('input[autocomplete="cc-number"]');
    if (!(await cardNumber.isVisible().catch(() => false))) {
      await page.waitForTimeout(1_000);
      await cardMethod.click();
    }
    await expect(cardNumber).toBeVisible({ timeout: 30_000 });
    // The hosted form can replace inputs after its asynchronous field events.
    // Let each blur request settle before filling the next field.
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
    const terms = page.getByRole('checkbox', {
      name: /By clicking Pay/i,
    });
    if (await terms.isVisible().catch(() => false)) {
      await terms.check();
      await expect(terms).toBeChecked();
    }
    const formIsValid = await cardNumber.evaluate(
      (input: HTMLInputElement) => input.form?.checkValidity() ?? false
    );
    expect(formIsValid).toBe(true);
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
