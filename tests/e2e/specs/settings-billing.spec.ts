import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';
import { E2E_TEST_SECRET } from '../fixtures/test-data';

async function seedSubscription(
  request: APIRequestContext,
  email: string,
  billingStatus: 'past_due' | 'unpaid' | 'active',
  billingExpired = false
) {
  const response = await request.patch('/api/e2e/users', {
    headers: { 'x-e2e-secret': E2E_TEST_SECRET },
    data: { email, billingStatus, billingExpired },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function readPlan(page: Page) {
  return page.evaluate(async () => {
    const moduleUrl = '/src/api/payment.ts';
    const { getCurrentPlan } = await import(/* @vite-ignore */ moduleUrl);
    return getCurrentPlan();
  });
}

test.afterEach(async ({ request }) => cleanupE2EUsers(request));

for (const status of ['past_due', 'unpaid'] as const) {
  test(`${status} retains portal access without granting paid entitlement`, async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request);
    await seedSubscription(request, user.email, status);
    await loginByForm(page, user);
    await page.goto('/settings/billing');

    await expect(page.getByTestId('billing-payment-recovery')).toBeVisible();
    const portal = page.getByTestId('customer-portal-button');
    await expect(portal).toBeEnabled();
    const plan = await readPlan(page);
    expect(plan.currentPlan.isFree).toBe(true);
    expect(plan.subscription).toBeNull();
    expect(plan.billingSubscription.status).toBe(status);

    // Exercise the real button and request, but keep local E2E independent of
    // external portal credentials. Provider ownership has dedicated unit tests.
    await page.route('**/_serverFn/**', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({
        status: 503,
        body: 'Portal unavailable in local test',
      });
    });
    const portalRequest = page.waitForRequest(
      (outgoing) =>
        outgoing.method() === 'POST' && outgoing.url().includes('/_serverFn/')
    );
    await portal.click();
    await portalRequest;
    await expect(portal).toBeEnabled();
    await page.unrouteAll({ behavior: 'wait' });

    // Simulate the persisted state after a successful provider recovery webhook.
    await seedSubscription(request, user.email, 'active');
    await page.reload();
    await expect(portal).toBeEnabled();
    await expect(page.getByTestId('billing-payment-recovery')).toHaveCount(0);
    const recovered = await readPlan(page);
    expect(recovered.currentPlan.isFree).toBe(false);
    expect(recovered.subscription.status).toBe('active');
  });
}

test('another account does not inherit an overdue subscription or its portal action', async ({
  page,
  request,
}) => {
  const overdue = await registerE2EUser(request);
  await seedSubscription(request, overdue.email, 'past_due');
  const other = await registerE2EUser(request);
  await loginByForm(page, other);
  await page.goto('/settings/billing');
  await expect(page.getByTestId('billing-upgrade-plan')).toBeVisible();
  await expect(page.getByTestId('customer-portal-button')).toHaveCount(0);
  await expect(page.getByTestId('billing-payment-recovery')).toHaveCount(0);
  const plan = await readPlan(page);
  expect(plan.currentPlan.isFree).toBe(true);
  expect(plan.subscription).toBeNull();
  expect(plan.billingSubscription).toBeNull();
});

test('expired active subscriptions retain management without entitlement', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
  await seedSubscription(request, user.email, 'active', true);
  await loginByForm(page, user);
  await page.goto('/settings/billing');
  await expect(page.getByTestId('customer-portal-button')).toBeEnabled();
  await expect(page.getByTestId('billing-upgrade-plan')).toHaveCount(0);
  const expired = await readPlan(page);
  expect(expired.currentPlan.isFree).toBe(true);
  expect(expired.subscription).toBeNull();
  expect(expired.billingSubscription).not.toBeNull();
  await seedSubscription(request, user.email, 'active');
  await page.reload();
  const renewed = await readPlan(page);
  expect(renewed.currentPlan.isFree).toBe(false);
  expect(renewed.subscription.status).toBe('active');
});
