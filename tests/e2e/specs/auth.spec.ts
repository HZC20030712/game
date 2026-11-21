import { expect, test } from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
  updateE2EUser,
} from '../fixtures/auth';
import { createE2EUser } from '../fixtures/test-data';

test.describe('authentication and protected routes', () => {
  test.beforeAll(async ({ request }) => {
    await cleanupE2EUsers(request);
  });

  test.afterAll(async ({ request }) => {
    await cleanupE2EUsers(request);
  });

  test('redirects guests from dashboard to login', async ({ page }) => {
    await page.goto('/dashboard');

    await expect(page).toHaveURL(/\/auth\/login/);
    await expect(page.locator('input[name="email"]')).toBeVisible();
  });

  test('renders standard autocomplete attributes on login and registration forms', async ({
    page,
  }) => {
    await page.goto('/auth/login');
    await page.waitForLoadState('networkidle');
    const loginForm = page.getByTestId('auth-login-form');
    const loginEmail = loginForm.locator('input[name="email"]');
    const loginPassword = loginForm.locator('input[name="password"]');
    const loginToggle = loginPassword
      .locator('..')
      .locator('button[type="button"]');

    await expect(loginEmail).toHaveAttribute('type', 'email');
    await expect(loginEmail).toHaveAttribute('autocomplete', 'username');
    await expect(loginPassword).toHaveAttribute('type', 'password');
    await expect(loginPassword).toHaveAttribute(
      'autocomplete',
      'current-password'
    );

    await loginToggle.click();
    await expect(loginPassword).toHaveAttribute('type', 'text');
    await expect(loginPassword).toHaveAttribute(
      'autocomplete',
      'current-password'
    );
    await loginToggle.click();
    await expect(loginPassword).toHaveAttribute('type', 'password');
    await expect(loginPassword).toHaveAttribute(
      'autocomplete',
      'current-password'
    );

    await page.goto('/auth/register');
    await page.waitForLoadState('networkidle');
    const registerForm = page.getByTestId('auth-register-form');
    const registerName = registerForm.locator('input[name="name"]');
    const registerEmail = registerForm.locator('input[name="email"]');
    const registerPassword = registerForm.locator('input[name="password"]');
    const registerToggle = registerPassword
      .locator('..')
      .locator('button[type="button"]');

    await expect(registerName).toHaveAttribute('autocomplete', 'name');
    await expect(registerEmail).toHaveAttribute('type', 'email');
    await expect(registerEmail).toHaveAttribute('autocomplete', 'username');
    await expect(registerPassword).toHaveAttribute('type', 'password');
    await expect(registerPassword).toHaveAttribute(
      'autocomplete',
      'new-password'
    );

    await registerToggle.click();
    await expect(registerPassword).toHaveAttribute('type', 'text');
    await expect(registerPassword).toHaveAttribute(
      'autocomplete',
      'new-password'
    );
    await registerToggle.click();
    await expect(registerPassword).toHaveAttribute('type', 'password');
    await expect(registerPassword).toHaveAttribute(
      'autocomplete',
      'new-password'
    );
  });

  test('allows a verified user to sign in and view dashboard', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request);

    await loginByForm(page, user);
    await expect(page).toHaveURL(/\/dashboard\/?$/);
  });

  test('allows a user to register from the register page', async ({
    page,
    request,
  }) => {
    const user = createE2EUser();

    await page.goto('/auth/register');
    await page.waitForLoadState('networkidle');
    await page.locator('input[name="name"]').fill(user.name);
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(user.password);
    const signUpResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/auth/sign-up/email') &&
        response.request().method() === 'POST'
    );
    await page.locator('form button[type="submit"]').click();
    expect((await signUpResponse).ok()).toBeTruthy();

    await updateE2EUser(request, {
      email: user.email,
      emailVerified: true,
      role: 'user',
    });
    await loginByForm(page, user);
    await expect(page).toHaveURL(/\/dashboard\/?$/);
  });

  test('validates the registration password before requesting an account', async ({
    page,
  }) => {
    let signUpRequestCount = 0;
    page.on('request', (request) => {
      if (
        request.url().includes('/api/auth/sign-up/email') &&
        request.method() === 'POST'
      ) {
        signUpRequestCount += 1;
      }
    });

    await page.goto('/auth/register');
    await page.waitForLoadState('networkidle');
    await page.locator('input[name="name"]').fill('E2E User');
    await page.locator('input[name="email"]').fill('e2e-short@example.test');
    await page.locator('input[name="password"]').fill('1234567');
    await page.locator('form button[type="submit"]').click();

    await expect(page.locator('input[name="password"]')).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(signUpRequestCount).toBe(0);
  });

  test('redirects non-admin users away from admin pages', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request);

    await loginByForm(page, user);
    await page.goto('/admin/users');

    await expect(page).toHaveURL(/\/dashboard\/?$/);
  });

  test('allows admin users to view the users dashboard', async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request, { role: 'admin' });

    await loginByForm(page, user);
    await page.goto('/admin/users');

    await expect(page).toHaveURL(/\/admin\/users\/?$/);
    await expect(
      page.getByRole('table').getByText(user.email).first()
    ).toBeVisible();

    await page
      .getByRole('table')
      .getByRole('row', { name: new RegExp(user.email) })
      .getByTestId('admin-user-detail-trigger')
      .click();
    const userDrawer = page.getByRole('dialog');
    await expect(userDrawer).toBeVisible();

    await userDrawer.locator('[data-slot="drawer-close"]').click();
    await expect(userDrawer).toBeHidden();
  });
});

test('offers verification recovery after registration and unverified login', async ({
  page,
  request,
}) => {
  const user = createE2EUser();
  await page.goto('/auth/register');
  await page.waitForLoadState('networkidle');
  await page.locator('input[name="name"]').fill(user.name);
  await page.locator('input[name="email"]').fill(user.email);
  await page.locator('input[name="password"]').fill(user.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByTestId('auth-resend-verification')).toBeEnabled();
  // Retain the registered address even if the user edits the form afterward.
  await page.locator('input[name="email"]').fill('e2e-edited@example.test');
  const resend = page.waitForResponse((r) =>
    r.url().includes('/send-verification-email')
  );
  await page.getByTestId('auth-resend-verification').click();
  const response = await resend;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().email).toBe(user.email);
  await expect(page.getByTestId('auth-resend-verification')).toBeDisabled();
  await page.goto('/auth/login');
  await page.waitForLoadState('networkidle');
  await page.locator('input[name="email"]').fill(user.email);
  await page.locator('input[name="password"]').fill(user.password);
  const login = page.waitForResponse((r) => r.url().includes('/sign-in/email'));
  await page.locator('form button[type="submit"]').click();
  expect((await login).status()).toBe(403);
  await expect(page.getByTestId('auth-resend-verification')).toBeEnabled();
  expect(await (await request.get('/api/auth/get-session')).json()).toBeNull();
});

test('keeps verification resend available after a delivery error', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
  await updateE2EUser(request, { email: user.email, emailVerified: false });
  await page.goto('/auth/login');
  await page.waitForLoadState('networkidle');
  await page.locator('input[name="email"]').fill(user.email);
  await page.locator('input[name="password"]').fill(user.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByTestId('auth-resend-verification')).toBeEnabled();
  await page.route('**/api/auth/send-verification-email', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'AUTH_EMAIL_SEND_FAILED',
        message: 'Delivery unavailable',
      }),
    })
  );
  const failed = page.waitForResponse((r) =>
    r.url().includes('/send-verification-email')
  );
  await page.getByTestId('auth-resend-verification').click();
  expect((await failed).status()).toBe(503);
  await expect(page.getByTestId('auth-resend-verification')).toBeEnabled();
  await page.unroute('**/api/auth/send-verification-email');
  const recovered = page.waitForResponse((r) =>
    r.url().includes('/send-verification-email')
  );
  await page.getByTestId('auth-resend-verification').click();
  expect((await recovered).status()).toBe(200);
  await expect(page.getByTestId('auth-resend-verification')).toBeDisabled();
});

test.describe('no-JavaScript native POST authentication', () => {
  test.afterAll(async ({ request }) => {
    await cleanupE2EUsers(request);
  });

  test('submits login and registration via POST without leaking credentials into URLs', async ({
    browser,
    request,
  }) => {
    const existing = await registerE2EUser(request);
    const created = createE2EUser();
    const baseURL = test.info().project.use.baseURL;
    const context = await browser.newContext({
      javaScriptEnabled: false,
      baseURL,
    });

    try {
      const page = await context.newPage();
      const recordedRequests: Array<{ method: string; url: string }> = [];
      page.on('request', (req) => {
        recordedRequests.push({ method: req.method(), url: req.url() });
      });

      const assertNoCredentialsInUrls = (email: string, password: string) => {
        const sensitive = [
          email,
          encodeURIComponent(email),
          password,
          encodeURIComponent(password),
        ];
        for (const candidate of sensitive) {
          expect(page.url()).not.toContain(candidate);
          for (const req of recordedRequests) {
            expect(req.url).not.toContain(candidate);
          }
        }
      };

      // 1. Invalid login over native POST redirects back with an alert, never GET with credentials.
      await page.goto(
        '/auth/login?callbackUrl=%2Fsettings%2Fprofile%3Ffrom%3Dnojs'
      );
      const loginForm = page.getByTestId('auth-login-form');
      await expect(loginForm).toHaveAttribute('method', /post/i);
      const wrongPassword = 'WrongNoJsPassword!123';
      await loginForm.locator('input[name="email"]').fill(existing.email);
      await loginForm.locator('input[name="password"]').fill(wrongPassword);
      await Promise.all([
        page.waitForURL((url) => url.pathname === '/auth/login'),
        loginForm.locator('button[type="submit"]').click(),
      ]);
      expect(
        recordedRequests.some(
          (req) =>
            req.method === 'POST' && new URL(req.url).pathname === '/auth/login'
        )
      ).toBe(true);
      expect(new URL(page.url()).searchParams.get('error')).toBe(
        'invalid_email_or_password'
      );
      await expect(page.locator('[role="alert"]')).toBeVisible();
      assertNoCredentialsInUrls(existing.email, wrongPassword);

      // 2. Valid login over native POST sets the session cookie and honors the safe callbackUrl.
      await loginForm.locator('input[name="email"]').fill(existing.email);
      await loginForm.locator('input[name="password"]').fill(existing.password);
      await Promise.all([
        page.waitForURL(
          (url) =>
            `${url.pathname}${url.search}` === '/settings/profile?from=nojs'
        ),
        loginForm.locator('button[type="submit"]').click(),
      ]);
      assertNoCredentialsInUrls(existing.email, existing.password);
      const session = await (
        await context.request.get('/api/auth/get-session')
      ).json();
      expect(session?.user?.email).toBe(existing.email);

      // 3. Valid registration over native POST creates the account and redirects to check_email.
      await context.clearCookies();
      await page.goto(
        '/zh/auth/register?callbackUrl=https%3A%2F%2Foutside.example.test'
      );
      const registerForm = page.getByTestId('auth-register-form');
      await expect(registerForm).toHaveAttribute('method', /post/i);
      await registerForm.locator('input[name="name"]').fill(created.name);
      await registerForm.locator('input[name="email"]').fill(created.email);
      await registerForm
        .locator('input[name="password"]')
        .fill(created.password);
      await Promise.all([
        page.waitForURL((url) => url.pathname === '/zh/auth/register'),
        registerForm.locator('button[type="submit"]').click(),
      ]);
      expect(
        recordedRequests.some(
          (req) =>
            req.method === 'POST' &&
            new URL(req.url).pathname === '/zh/auth/register'
        )
      ).toBe(true);
      const registerUrl = new URL(page.url());
      expect(registerUrl.searchParams.get('status')).toBe('check_email');
      expect(registerUrl.searchParams.get('callbackUrl')).toBeNull();
      await expect(page.locator('output')).toBeVisible();
      assertNoCredentialsInUrls(created.email, created.password);

      // 4. Verify the newly registered user can log in after email verification.
      await updateE2EUser(request, {
        email: created.email,
        emailVerified: true,
        role: 'user',
      });
      await page.goto(
        '/zh/auth/login?callbackUrl=https%3A%2F%2Foutside.example.test'
      );
      await page
        .getByTestId('auth-login-form')
        .locator('input[name="email"]')
        .fill(created.email);
      await page
        .getByTestId('auth-login-form')
        .locator('input[name="password"]')
        .fill(created.password);
      await Promise.all([
        page.waitForURL((url) => url.pathname === '/zh/dashboard'),
        page
          .getByTestId('auth-login-form')
          .locator('button[type="submit"]')
          .click(),
      ]);
      assertNoCredentialsInUrls(created.email, created.password);
    } finally {
      await context.close();
    }
  });
});
