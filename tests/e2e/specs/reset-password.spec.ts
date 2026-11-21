import { expect, test } from '@playwright/test';
import {
  cleanupE2EUsers,
  getPasswordResetEmail,
  registerE2EUser,
} from '../fixtures/auth';
import { E2E_TEST_SECRET } from '../fixtures/test-data';

test('password reset inbox requires the E2E secret and a test recipient', async ({
  request,
}) => {
  const rejectedHeaders: Record<string, string>[] = [
    {},
    { 'x-e2e-secret': 'incorrect-secret' },
  ];
  for (const headers of rejectedHeaders) {
    const response = await request.get('/api/e2e/users', {
      headers,
      params: {
        email: 'e2e-inbox@example.test',
        passwordResetEmail: 'true',
      },
    });
    expect(response.status()).toBe(404);
  }
  for (const email of ['user@example.test', 'e2e-user@example.com']) {
    const response = await request.get('/api/e2e/users', {
      headers: { 'x-e2e-secret': E2E_TEST_SECRET },
      params: { email, passwordResetEmail: 'true' },
    });
    expect(response.status()).toBe(400);
  }
});

test('renders standard autocomplete attributes on forgot-password and reset-password forms', async ({
  page,
}) => {
  await page.goto('/auth/forgot-password');
  await page.waitForLoadState('networkidle');
  const forgotEmail = page.locator('input[name="email"]');
  await expect(forgotEmail).toHaveAttribute('type', 'email');
  await expect(forgotEmail).toHaveAttribute('autocomplete', 'username');

  await page.goto('/auth/reset-password?token=e2e-reset-token');
  await page.waitForLoadState('networkidle');
  const resetPassword = page.locator('input[name="password"]');
  const resetToggle = resetPassword
    .locator('..')
    .locator('button[type="button"]');

  await expect(resetPassword).toHaveAttribute('type', 'password');
  await expect(resetPassword).toHaveAttribute('autocomplete', 'new-password');

  await resetToggle.click();
  await expect(resetPassword).toHaveAttribute('type', 'text');
  await expect(resetPassword).toHaveAttribute('autocomplete', 'new-password');
  await resetToggle.click();
  await expect(resetPassword).toHaveAttribute('type', 'password');
  await expect(resetPassword).toHaveAttribute('autocomplete', 'new-password');
});

for (const prefix of ['', '/zh']) {
  test(`recovers a password through its emailed token and rejects replay (${prefix || 'en'})`, async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request);
    const newPassword = 'RecoveredPassword123456!';
    try {
      await page.goto(`${prefix}/auth/forgot-password`);
      await page.waitForLoadState('networkidle');
      await page.locator('input[name="email"]').fill(user.email);
      const requested = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().includes('/api/auth/request-password-reset')
      );
      await page.locator('form button[type="submit"]').click();
      expect((await requested).status()).toBe(200);

      const link = await getPasswordResetEmail(request, user.email);
      // Follow the real auth callback, rather than creating a token in the fixture.
      await page.goto(link);
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === `${prefix}/auth/reset-password` &&
          Boolean(url.searchParams.get('token'))
      );
      const token = new URL(page.url()).searchParams.get('token')!;
      await page.waitForLoadState('networkidle');
      await page.locator('input[name="password"]').fill(newPassword);
      const reset = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname === '/api/auth/reset-password'
      );
      await page.locator('form button[type="submit"]').click();
      expect((await reset).status()).toBe(200);
      await expect(page).toHaveURL(
        (url) => url.pathname === `${prefix}/auth/login`
      );

      const replay = await page.request.post('/api/auth/reset-password', {
        headers: { Origin: new URL(page.url()).origin },
        data: { token, newPassword: 'ReplayedPassword123456!' },
      });
      expect(replay.status()).toBe(400);
      expect(await replay.json()).toMatchObject({ code: 'INVALID_TOKEN' });

      const loginForm = page.getByTestId('auth-login-form');
      await loginForm.locator('input[name="email"]').fill(user.email);
      await loginForm.locator('input[name="password"]').fill(user.password);
      const oldLogin = page.waitForResponse((response) =>
        response.url().includes('/api/auth/sign-in/email')
      );
      await loginForm.locator('button[type="submit"]').click();
      expect((await oldLogin).status()).toBe(401);
      expect(
        await (await page.request.get('/api/auth/get-session')).json()
      ).toBeNull();
      await expect(loginForm.locator('button[type="submit"]')).toBeEnabled();
      await loginForm.locator('input[name="password"]').fill(newPassword);
      const newLogin = page.waitForResponse((response) =>
        response.url().includes('/api/auth/sign-in/email')
      );
      await loginForm.locator('button[type="submit"]').click();
      expect((await newLogin).status()).toBe(200);
      await expect(page).toHaveURL(
        (url) => url.pathname === `${prefix}/dashboard`
      );
      const session = await (
        await page.request.get('/api/auth/get-session')
      ).json();
      expect(session.user.email).toBe(user.email);
    } finally {
      await cleanupE2EUsers(request);
    }
  });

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
