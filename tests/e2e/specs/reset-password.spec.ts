import { expect, test } from '@playwright/test';

for (const prefix of ['', '/zh']) {
  test(`reset password renders consistently before and after hydration (${prefix || 'en'})`, async ({
    browser,
    page,
  }) => {
    const path = `${prefix}/auth/reset-password?token=e2e-reset-token`;
    const serverContext = await browser.newContext({
      javaScriptEnabled: false,
      baseURL: test.info().project.use.baseURL,
    });
    const serverPage = await serverContext.newPage();
    await serverPage.goto(path);
    await expect(serverPage.locator('input[name="password"]')).toBeVisible();
    await serverContext.close();

    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('input[name="password"]')).toBeVisible();
    expect(errors).toEqual([]);

    await page.locator('input[name="password"]').fill('Password123456!');
    const reset = page.waitForResponse((response) =>
      response.url().includes('/api/auth/reset-password')
    );
    await page.locator('form button[type="submit"]').click();
    const response = await reset;
    expect(response.request().postDataJSON()).toEqual({
      token: 'e2e-reset-token',
      newPassword: 'Password123456!',
    });
    expect(response.status()).toBe(400);
    await expect(page.locator('input[name="password"]')).toBeEnabled();
  });

  for (const search of ['', '?token=e2e-reset-token&error=invalid_token']) {
    test(`reset password blocks unusable links (${prefix || 'en'}${search})`, async ({
      page,
    }) => {
      await page.goto(`${prefix}/auth/reset-password${search}`);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('input[name="password"]')).toHaveCount(0);
      await expect(page.locator('a[href$="/auth/login"]')).toBeVisible();
    });
  }
}
