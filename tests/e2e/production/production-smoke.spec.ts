import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { hashPassword } from 'better-auth/crypto';
import { getD1Database } from '../../../scripts/parse-wrangler';
import { installPageHealthMonitor } from '../fixtures/page-health';

test.beforeEach(async ({ page }) => {
  // Keep application code and error checks real without requiring the optional
  // hosted chat service to be reachable during local Worker verification.
  await page.route('https://client.crisp.chat/l.js', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: '/* External chat transport is outside the local smoke contract. */',
    })
  );
});

const ssrPages = [
  { path: '/' },
  { path: '/pricing' },
  { path: '/blog' },
  { path: '/auth/login' },
] as const;

test('production Worker serves SSR pages and the health API', async ({
  page,
  request,
}) => {
  const monitor = installPageHealthMonitor(page);

  for (const { path } of ssrPages) {
    await test.step(path, async () => {
      const response = await page.goto(path, {
        waitUntil: 'domcontentloaded',
      });
      expect(response?.ok(), `${path} should return 2xx`).toBeTruthy();
      expect(response?.headers()['content-type']).toContain('text/html');
      await expect(page).toHaveURL((url) => url.pathname === path);
      await expect(page.locator('#main-content')).toBeVisible();
    });
  }

  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/auth\/login/);
  await expect(page.locator('input[name="email"]')).toBeVisible();

  const health = await request.get('/api/ping');
  await expect(health).toBeOK();
  expect(await health.json()).toEqual({ message: 'pong' });

  const testHelper = await request.delete('/api/e2e/users', {
    headers: { 'x-e2e-secret': 'local-e2e-secret' },
  });
  expect(testHelper.status()).toBe(404);
  const serviceHelper = await request.post('/api/e2e/services', {
    headers: { 'x-e2e-secret': 'local-e2e-secret' },
  });
  expect(serviceHelper.status()).toBe(404);
  monitor.expectNoErrors('production SSR and API responses');
});

test('production hydration supports pricing selection and persisted authenticated changes', async ({
  page,
  baseURL,
}) => {
  if (
    !baseURL ||
    !['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname)
  ) {
    throw new Error('Production smoke runs only against the local Worker');
  }
  const database = getD1Database();
  if (!database) throw new Error('Missing local D1 configuration');
  const id = `e2e-production-${crypto.randomUUID()}`;
  const email = `${id}@example.test`;
  const password = 'E2e-production-test-password!';
  const hash = await hashPassword(password);
  const sql = (command: string) =>
    execFileSync(
      'pnpm',
      [
        'exec',
        'wrangler',
        'd1',
        'execute',
        database.name,
        '--local',
        '--persist-to',
        './.wrangler/e2e-state',
        '--command',
        command,
      ],
      { stdio: 'pipe' }
    );
  // Seed only the isolated local D1. Production exposes no test helper routes
  // and this flow must not send verification mail to an external service.
  sql(`INSERT INTO user (id,name,email,email_verified,role,created_at,updated_at)
    VALUES ('${id}','E2E Production','${email}',1,'user',${Date.now()},${Date.now()});
    INSERT INTO account (id,account_id,provider_id,user_id,password,created_at,updated_at)
    VALUES ('${id}','${id}','credential','${id}','${hash}',${Date.now()},${Date.now()});`);
  try {
    const monitor = installPageHealthMonitor(page);
    await page.goto('/pricing');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('pricing-interval-year').click();
    await expect(page.getByTestId('pricing-interval-year')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await page.goto('/auth/login?callbackUrl=%2Fsettings%2Fprofile');
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('form button[type="submit"]').click();
    await expect(page).toHaveURL(/\/settings\/profile$/);
    const name = 'E2E Persisted Production';
    await page.locator('input[name="name"]').fill(name);
    const saved = page.waitForResponse(
      (response) =>
        response.url().includes('/api/auth/update-user') &&
        response.request().method() === 'POST'
    );
    await page.locator('form button[type="submit"]').click();
    expect((await saved).ok()).toBe(true);
    await page.reload();
    await expect(page.locator('input[name="name"]')).toHaveValue(name);
    monitor.expectNoErrors('production hydration and authenticated mutation');
  } finally {
    sql(`DELETE FROM user WHERE id='${id}' AND email='${email}';`);
  }
});
