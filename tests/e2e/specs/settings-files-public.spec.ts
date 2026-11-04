import { expect, test } from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';

test('public avatars remain owned, appear in Files, and can be deleted', async ({
  page,
  request,
  browser,
}) => {
  const owner = await registerE2EUser(request);
  const anonymous = await browser.newContext();
  try {
    await loginByForm(page, owner);
    await page.goto('/settings/files');
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('file-upload-trigger')).toBeVisible();
    // Keep the client query cache alive across navigation.
    await page.locator('a[href="/settings/profile"]').first().click();
    await expect(page).toHaveURL(/\/settings\/profile$/);
    const updated = page.waitForResponse(
      (response) =>
        response.url().includes('/api/auth/update-user') &&
        response.request().method() === 'POST'
    );
    const filename = `e2e-public-avatar-${Date.now()}.png`;
    await page.locator('input[type="file"]').setInputFiles({
      name: filename,
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV1sAAAAASUVORK5CYII=',
        'base64'
      ),
    });
    const response = await updated;
    expect(response.status()).toBe(200);
    const avatarUrl = response.request().postDataJSON().image as string;
    expect((await anonymous.request.get(avatarUrl)).status()).toBe(200);

    await page.locator('a[href="/settings/files"]').first().click();
    await expect(page).toHaveURL(/\/settings\/files$/);
    const row = page.getByRole('row').filter({ hasText: filename });
    await expect(row).toBeVisible();
    await row.locator('[data-testid^="file-actions-"]').click();
    await page.locator('[data-testid^="file-delete-"]').click();
    await expect(row).toHaveCount(0);
    expect((await anonymous.request.get(avatarUrl)).status()).toBe(404);
  } finally {
    await anonymous.close();
    await cleanupE2EUsers(request);
  }
});
