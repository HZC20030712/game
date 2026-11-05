import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { E2E_TEST_SECRET } from '../fixtures/test-data';
import { installPageHealthMonitor } from '../fixtures/page-health';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';

async function deletionLink(request: APIRequestContext, email: string) {
  const response = await request.get('/api/e2e/users', {
    headers: { 'x-e2e-secret': E2E_TEST_SECRET },
    params: { email, deletionEmail: 'true' },
  });
  expect(response.ok()).toBe(true);
  const { url } = await response.json();
  expect(typeof url).toBe('string');
  return url as string;
}

async function requestDeletion(page: Page, email: string) {
  const response = await page.request.post('/api/auth/delete-user', {
    headers: { Origin: new URL(page.url()).origin },
    data: {},
  });
  expect(response.status()).toBe(200);
  expect((await response.json()).message).toBe('Verification email sent');
  return deletionLink(page.request, email);
}

async function submitConfirmation(page: Page) {
  const response = page.waitForResponse(
    (response) =>
      response.url().includes('/api/auth/delete-user') &&
      response.request().method() === 'POST'
  );
  await page.getByTestId('delete-account-final-confirm').click();
  return response;
}

test('account deletion removes private files and public avatars', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
  const monitor = installPageHealthMonitor(page);
  try {
    await loginByForm(page, user);
    await page.goto('/settings/files');
    await page.getByTestId('file-upload-trigger').click();
    const dialog = page.getByTestId('file-upload-dialog');
    const fileName = `e2e-deletion-${Date.now()}.txt`;
    await dialog.locator('#file-input').setInputFiles({
      name: fileName,
      mimeType: 'text/plain',
      buffer: Buffer.from('Account deletion fixture'),
    });
    await dialog.getByTestId('file-upload-submit').click();
    const fileRow = page.getByRole('row').filter({ hasText: fileName });
    await expect(fileRow).toBeVisible();
    const fileUrl = await fileRow
      .locator('a[target="_blank"]')
      .getAttribute('href');
    expect(fileUrl).toBeTruthy();
    expect((await page.request.get(fileUrl!)).status()).toBe(200);

    await page.goto('/settings/profile');
    const avatarUpdated = page.waitForResponse(
      (response) =>
        response.url().includes('/api/auth/update-user') &&
        response.request().method() === 'POST'
    );
    await page.locator('input[type="file"]').setInputFiles({
      name: 'e2e-deletion-avatar.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1sAAAAASUVORK5CYII=',
        'base64'
      ),
    });
    const updated = await avatarUpdated;
    expect(updated.status()).toBe(200);
    const avatarUrl = updated.request().postDataJSON().image as string;
    // Public access is verified with a request context that has no login cookie.
    expect((await request.get(avatarUrl)).status()).toBe(200);

    await page.goto('/settings/security');
    await page.getByTestId('delete-account-trigger').click();
    const deleted = page.waitForResponse(
      (response) =>
        response.url().includes('/api/auth/delete-user') &&
        response.request().method() === 'POST'
    );
    await page.getByTestId('delete-account-confirm').click();
    expect((await deleted).status()).toBe(200);
    await expect(page.getByTestId('delete-account-email-sent')).toBeVisible();
    await expect(page).toHaveURL(/\/settings\/security$/);
    expect((await request.get(avatarUrl)).status()).toBe(200);
    expect((await page.request.get(fileUrl!)).status()).toBe(200);
    const url = await deletionLink(request, user.email);
    await page.goto(url);
    await expect(
      page.getByTestId('delete-account-final-confirm')
    ).toBeEnabled();
    // Neither loading the email page nor a GET to the auth callback may delete.
    const token = new URL(url).searchParams.get('token');
    const callback = await page.request.get('/api/auth/delete-user/callback', {
      params: { token: token! },
    });
    expect(callback.status()).toBe(405);
    expect((await request.get(avatarUrl)).status()).toBe(200);
    expect((await submitConfirmation(page)).status()).toBe(200);
    await expect(page).toHaveURL(/\/$/);
    const session = await page.request.get('/api/auth/get-session');
    expect(session.status()).toBe(200);
    expect(await session.json()).toBeNull();
    expect((await request.get(avatarUrl)).status()).toBe(404);
    expect((await page.request.get(fileUrl!)).status()).toBe(404);
    const signIn = await page.request.post('/api/auth/sign-in/email', {
      headers: { Origin: new URL(page.url()).origin },
      data: { email: user.email, password: user.password },
    });
    expect(signIn.status()).toBeGreaterThanOrEqual(400);
    monitor.expectNoErrors('email-confirmed account deletion');
  } finally {
    await cleanupE2EUsers(request);
  }
});

for (const locale of ['en', 'zh']) {
  test(`signed-out deletion confirmation returns through login (${locale})`, async ({
    page,
    request,
  }) => {
    const user = await registerE2EUser(request);
    const monitor = installPageHealthMonitor(page);
    try {
      await loginByForm(page, user);
      const url = new URL(await requestDeletion(page, user.email));
      await page.request.post('/api/auth/sign-out', {
        headers: { Origin: url.origin },
        data: {},
      });
      if (locale === 'zh') url.pathname = '/zh/delete-account';
      await page.goto(url.toString());
      await expect(
        page.getByTestId('delete-account-final-confirm')
      ).toHaveCount(0);
      await page.getByTestId('delete-account-login').click();
      const form = page.getByTestId('auth-login-form');
      await form.locator('input[name="email"]').fill(user.email);
      await form.locator('input[name="password"]').fill(user.password);
      await form.locator('button[type="submit"]').click();
      await expect(page).toHaveURL(url.toString());
      await expect(
        page.getByTestId('delete-account-final-confirm')
      ).toBeEnabled();
      expect((await submitConfirmation(page)).status()).toBe(200);
      await expect(page).not.toHaveURL(url.toString());
      monitor.expectNoErrors('deletion confirmation login');
    } finally {
      await cleanupE2EUsers(request);
    }
  });
}

test('missing and invalid deletion tokens preserve the signed-in account', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
  const monitor = installPageHealthMonitor(page);
  try {
    await loginByForm(page, user);
    await page.goto('/delete-account');
    await expect(page.getByTestId('delete-account-final-confirm')).toHaveCount(
      0
    );
    await page.goto(`/delete-account?token=${'a'.repeat(32)}`);
    await expect(
      page.getByTestId('delete-account-final-confirm')
    ).toBeEnabled();
    monitor.expectNoErrors('invalid deletion token page');
    expect((await submitConfirmation(page)).status()).toBe(404);
    await expect(page.getByTestId('delete-account-error')).toBeVisible();
    const session = await (
      await page.request.get('/api/auth/get-session')
    ).json();
    expect(session.user.email).toBe(user.email);
  } finally {
    await cleanupE2EUsers(request);
  }
});

test('another account cannot use the emailed deletion token', async ({
  page,
  request,
}) => {
  const owner = await registerE2EUser(request);
  const other = await registerE2EUser(request);
  try {
    await loginByForm(page, owner);
    const url = await requestDeletion(page, owner.email);
    await page.request.post('/api/auth/sign-out', {
      headers: { Origin: new URL(page.url()).origin },
      data: {},
    });
    await loginByForm(page, other);
    await page.goto(url);
    expect((await submitConfirmation(page)).status()).toBe(404);
    await expect(page.getByTestId('delete-account-error')).toBeVisible();
    for (const user of [owner, other]) {
      const state = await request.get('/api/e2e/users', {
        headers: { 'x-e2e-secret': E2E_TEST_SECRET },
        params: { email: user.email },
      });
      expect((await state.json()).user).not.toBeNull();
    }
  } finally {
    await cleanupE2EUsers(request);
  }
});

test('mail failure preserves the account and allows requesting a new link', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
  try {
    await loginByForm(page, user);
    await page.goto('/settings/security');
    await page.route('**/api/auth/delete-user', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'AUTH_EMAIL_SEND_FAILED',
          message: 'Mail delivery unavailable',
        }),
      })
    );
    await page.getByTestId('delete-account-trigger').click();
    await page.getByTestId('delete-account-confirm').click();
    await expect(
      page.getByTestId('delete-account-request-error')
    ).toBeVisible();
    await expect(page.getByTestId('delete-account-email-sent')).toHaveCount(0);
    const session = await (
      await page.request.get('/api/auth/get-session')
    ).json();
    expect(session.user.email).toBe(user.email);
    await page.unroute('**/api/auth/delete-user');
    await page.getByTestId('delete-account-trigger').click();
    await page.getByTestId('delete-account-confirm').click();
    await expect(page.getByTestId('delete-account-email-sent')).toBeVisible();
    expect(await deletionLink(request, user.email)).toBeTruthy();
  } finally {
    await cleanupE2EUsers(request);
  }
});
