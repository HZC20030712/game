import { expect, test } from '@playwright/test';
import { installPageHealthMonitor } from '../fixtures/page-health';

function expectSecurityHeaders(headers: Record<string, string>) {
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['x-frame-options']).toBe('SAMEORIGIN');
  expect(headers['content-security-policy']).toBe("frame-ancestors 'self'");
}

test('HTML remains interactive with the default response policies', async ({
  page,
}) => {
  const monitor = installPageHealthMonitor(page);
  const response = await page.goto('/pricing');
  expect(response?.ok()).toBe(true);
  expectSecurityHeaders(await response!.allHeaders());
  // Wait for the development module graph and hydration before interacting.
  await page.waitForLoadState('networkidle');
  const yearly = page.getByTestId('pricing-interval-year');
  await yearly.click();
  await expect(yearly).toHaveAttribute('aria-pressed', 'true');
  monitor.expectNoErrors('pricing with response policies');
});

test('API responses keep their body and status with security headers', async ({
  request,
}) => {
  const response = await request.get('/api/ping');
  expect(response.status()).toBe(200);
  expectSecurityHeaders(response.headers());
  expect(await response.json()).toEqual({ message: 'pong' });
});

test('authentication redirects retain security headers', async ({
  request,
}) => {
  const response = await request.get('/dashboard', { maxRedirects: 0 });
  expect(response.status()).toBeGreaterThanOrEqual(300);
  expect(response.status()).toBeLessThan(400);
  expect(response.headers().location).toContain('/auth/login');
  expectSecurityHeaders(response.headers());
});
