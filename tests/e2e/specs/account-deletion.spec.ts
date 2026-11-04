import { expect, test } from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';

test('account deletion removes private files and public avatars', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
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
    await expect(page).toHaveURL(/\/$/);
    expect((await request.get(avatarUrl)).status()).toBe(404);
    expect((await page.request.get(fileUrl!)).status()).toBe(404);
    const signIn = await page.request.post('/api/auth/sign-in/email', {
      headers: { Origin: new URL(page.url()).origin },
      data: { email: user.email, password: user.password },
    });
    expect(signIn.status()).toBeGreaterThanOrEqual(400);
  } finally {
    await cleanupE2EUsers(request);
  }
});
