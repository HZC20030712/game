import { expect, test } from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';

test.afterEach(async ({ request }) => cleanupE2EUsers(request));

test('failed ban and unban preserve state; successful retries update the user', async ({
  page,
  request,
}) => {
  const admin = await registerE2EUser(request, { role: 'admin' });
  const target = await registerE2EUser(request);
  await loginByForm(page, admin);
  await page.goto('/admin/users');
  const row = page.getByRole('row').filter({ hasText: target.email });
  await row.getByTestId('admin-user-detail-trigger').click();
  await page.waitForLoadState('networkidle');

  for (const action of ['ban', 'unban'] as const) {
    const endpoint = `**/api/auth/admin/${action}-user`;
    const trigger = page.getByTestId(`admin-user-${action}`);
    let refetches = 0;
    const countRefetch = (outgoing: import('@playwright/test').Request) => {
      if (outgoing.method() === 'GET' && outgoing.url().includes('/_serverFn/'))
        refetches++;
    };
    await page.route(endpoint, (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'FORBIDDEN',
          message: 'Test operation rejected',
        }),
      })
    );
    page.on('request', countRefetch);
    await trigger.click();
    await expect(page.getByTestId('admin-user-mutation-error')).toBeVisible();
    await expect(trigger).toBeEnabled();
    await expect(
      page.locator('[data-sonner-toast][data-type="success"]')
    ).toHaveCount(0);
    expect(refetches).toBe(0);
    page.off('request', countRefetch);
    await page.unroute(endpoint);

    const result = page.waitForResponse((response) =>
      response.url().includes(`/api/auth/admin/${action}-user`)
    );
    await trigger.click();
    const response = await result;
    expect(response.ok(), await response.text()).toBeTruthy();
    expect((await response.json()).user.banned).toBe(action === 'ban');
    await expect(page.getByTestId('admin-user-mutation-error')).toHaveCount(0);
    await expect(
      page.getByTestId(`admin-user-${action === 'ban' ? 'unban' : 'ban'}`)
    ).toBeVisible();
    // Let the successful notification expire before asserting the next failure.
    await expect(
      page.locator('[data-sonner-toast][data-type="success"]')
    ).toHaveCount(0, { timeout: 10_000 });
  }
});
