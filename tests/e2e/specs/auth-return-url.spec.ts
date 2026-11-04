import { expect, test, type Page } from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
  updateE2EUser,
} from '../fixtures/auth';
import { createE2EUser, type E2EUser } from '../fixtures/test-data';

function authUrl(path: string, callbackUrl: string) {
  return `${path}?${new URLSearchParams({ callbackUrl })}`;
}

async function submitLogin(page: Page, user: E2EUser) {
  await page.waitForLoadState('networkidle');
  // SPA navigation updates the URL before the previous route's form unmounts.
  const form = page.getByTestId('auth-login-form');
  await expect(form).toBeVisible();
  await form.locator('input[name="email"]').fill(user.email);
  await form.locator('input[name="password"]').fill(user.password);
  const response = page.waitForResponse(
    (response) =>
      response.url().includes('/api/auth/sign-in/email') &&
      response.request().method() === 'POST'
  );
  await form.locator('button[type="submit"]').click();
  return response;
}

test.describe('safe authentication return destinations', () => {
  test.afterAll(async ({ request }) => {
    await cleanupE2EUsers(request);
  });

  test('returns a guest to the protected settings destination after login', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request);
    const destination = '/settings/profile?from=return-test#account';
    await page.goto(destination);
    await expect(page).toHaveURL(/\/auth\/login\?/);
    expect(new URL(page.url()).searchParams.get('callbackUrl')).toBe(
      destination.split('#')[0]
    );

    const response = await submitLogin(page, user);
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON().callbackURL).toBe(
      new URL(destination, page.url()).href
    );
    await expect(page).toHaveURL(
      (url) => `${url.pathname}${url.search}${url.hash}` === destination
    );
  });

  test('keeps locale, query and hash through login and registration links', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request);
    const destination = '/zh/settings/profile?from=return-test#account';
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(authUrl('/zh/auth/login', destination));
    await page.waitForLoadState('networkidle');
    await page.locator('a[href*="/auth/register?"]').click();
    await expect(page).toHaveURL(/\/zh\/auth\/register\?/);
    expect(new URL(page.url()).searchParams.get('callbackUrl')).toBe(
      destination
    );
    await page.locator('a[href*="/auth/login?"]').click();
    await expect(page).toHaveURL(/\/zh\/auth\/login\?/);
    expect(new URL(page.url()).searchParams.get('callbackUrl')).toBe(
      destination
    );

    expect((await submitLogin(page, user)).ok()).toBeTruthy();
    await expect(page).toHaveURL(
      (url) => `${url.pathname}${url.search}${url.hash}` === destination
    );
    expect(
      errors.filter((message) => /hydration|did not match/i.test(message))
    ).toEqual([]);
  });

  for (const destination of [
    'https://outside.example.test/settings',
    '//outside.example.test',
    '/%252foutside.example.test',
    '/zh/auth/login',
  ]) {
    test(`falls back safely after login with ${destination}`, async ({
      page,
      request,
    }) => {
      const user = await registerE2EUser(request);
      await page.goto(authUrl('/auth/login', destination));
      const origin = new URL(page.url()).origin;
      const response = await submitLogin(page, user);
      expect(response.ok()).toBeTruthy();
      expect(response.request().postDataJSON().callbackURL).toBe(
        `${origin}/dashboard`
      );
      await expect(page).toHaveURL(`${origin}/dashboard`);
    });
  }

  test('redirects an authenticated guest to a safe destination on login and registration', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request);
    await loginByForm(page, user);
    const destination = '/settings/profile?from=guest#account';
    await page.goto(authUrl('/auth/login', destination));
    await expect(page).toHaveURL(
      (url) => `${url.pathname}${url.search}${url.hash}` === destination
    );
    await page.goto(authUrl('/auth/register', '//outside.example.test'));
    await expect(page).toHaveURL(/\/dashboard\/?$/);
  });

  test('carries the destination into registration and verification resend requests', async ({
    page,
  }) => {
    const user = createE2EUser();
    const destination = '/settings/profile?from=verification#account';
    await page.goto(authUrl('/auth/register', destination));
    await page.waitForLoadState('networkidle');
    const callbackURL = new URL(destination, page.url()).href;
    await page.locator('input[name="name"]').fill(user.name);
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(user.password);
    const registered = page.waitForResponse((response) =>
      response.url().includes('/api/auth/sign-up/email')
    );
    await page.locator('form button[type="submit"]').click();
    const response = await registered;
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON().callbackURL).toBe(callbackURL);

    const resend = page.getByTestId('auth-resend-verification');
    await expect(resend).toBeEnabled();
    const resent = page.waitForResponse((response) =>
      response.url().includes('/api/auth/send-verification-email')
    );
    await resend.click();
    const resendResponse = await resent;
    expect(resendResponse.ok()).toBeTruthy();
    expect(resendResponse.request().postDataJSON().callbackURL).toBe(
      callbackURL
    );
  });

  test('keeps an unverified session on login without a redirect loop', async ({
    page,
    request,
    context,
  }) => {
    const user = await registerE2EUser(request);
    await loginByForm(page, user);
    await updateE2EUser(request, {
      email: user.email,
      emailVerified: false,
    });
    // Refresh the cached session data while retaining the session token.
    await context.clearCookies({ name: /session_data$/ });
    const destination = '/settings/profile';
    await page.goto(authUrl('/auth/login', destination));
    await page.waitForLoadState('networkidle');
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page).toHaveURL(/\/auth\/login\?/);
    await page.locator('a[href*="/auth/register?"]').click();
    await expect(page).toHaveURL(/\/auth\/register\?/);
    expect(new URL(page.url()).searchParams.get('callbackUrl')).toBe(
      destination
    );
  });
});
