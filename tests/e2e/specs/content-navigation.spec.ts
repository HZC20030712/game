import { expect, test } from '@playwright/test';
import { installPageHealthMonitor } from '../fixtures/page-health';

for (const prefix of ['', '/zh']) {
  test(`content detail navigation and refresh preserve locale ${prefix || 'en'}`, async ({
    page,
  }) => {
    const monitor = installPageHealthMonitor(page);
    await page.goto(`${prefix}/blog`);
    await page.waitForLoadState('networkidle');
    await page.locator(`a[href="${prefix}/blog/getting-started"]`).click();
    await expect(page).toHaveURL(new RegExp(`${prefix}/blog/getting-started$`));
    await expect(page.locator('article')).toHaveAttribute(
      'lang',
      prefix ? 'zh-CN' : 'en'
    );
    const anchor = page.locator('article a[href^="#"]').first();
    const href = await anchor.getAttribute('href');
    expect(href).toBeTruthy();
    await anchor.click();
    await expect.poll(() => new URL(page.url()).hash).toBe(encodeURI(href!));
    await page.reload();
    await expect(page.locator('article')).toHaveAttribute(
      'lang',
      prefix ? 'zh-CN' : 'en'
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      new RegExp(`${prefix}/blog/getting-started$`)
    );
    monitor.expectNoErrors('content navigation');
  });
}

test('unknown article returns a not-found response', async ({ request }) => {
  const response = await request.get('/blog/nonexistent-content-e2e');
  expect(response.status()).toBe(404);
});
