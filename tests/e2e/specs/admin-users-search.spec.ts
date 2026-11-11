import { expect, test } from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';

test('admin APIs reject guests and ordinary users through the Worker', async ({
  page,
  request,
  browser,
}) => {
  const admin = await registerE2EUser(request, { role: 'admin' });
  const ordinary = await registerE2EUser(request);
  const outsider = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
  });
  try {
    await loginByForm(page, admin);
    const listed = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response.url().includes('/_serverFn/')
    );
    await page.goto('/admin/users');
    const listResponse = await listed;
    expect(listResponse.status()).toBe(200);
    const listRequest = listResponse.request();
    const headers = await listRequest.allHeaders();
    delete headers.cookie;
    delete headers.authorization;
    delete headers.host;
    const origin = new URL(page.url()).origin;
    const session = await (
      await page.request.get('/api/auth/get-session')
    ).json();

    const guestList = await outsider.request.get(listRequest.url(), {
      headers,
    });
    expect(guestList.status()).toBe(401);
    expect(await guestList.json()).toMatchObject({ error: 'Unauthorized' });

    const login = await outsider.request.post('/api/auth/sign-in/email', {
      headers: { Origin: origin },
      data: { email: ordinary.email, password: ordinary.password },
    });
    expect(login.status()).toBe(200);
    const forbiddenList = await outsider.request.get(listRequest.url(), {
      headers,
    });
    expect(forbiddenList.status()).toBe(403);
    expect(await forbiddenList.json()).toMatchObject({ error: 'Forbidden' });
    const ban = await outsider.request.post('/api/auth/admin/ban-user', {
      headers: { Origin: origin },
      data: { userId: session.user.id, banReason: 'Permission boundary test' },
    });
    expect(ban.status()).toBe(403);
    // A fresh login proves the rejected mutation did not ban the target.
    const unaffected = await outsider.request.post('/api/auth/sign-in/email', {
      headers: { Origin: origin },
      data: { email: admin.email, password: admin.password },
    });
    expect(unaffected.status()).toBe(200);
    expect(
      (await outsider.request.get(listRequest.url(), { headers })).status()
    ).toBe(200);
  } finally {
    await outsider.close();
    await cleanupE2EUsers(request);
  }
});

test('admin search matches special characters literally', async ({
  page,
  request,
}) => {
  await cleanupE2EUsers(request);
  try {
    const admin = await registerE2EUser(request, { role: 'admin' });
    const suffix = Date.now();
    const literal = await registerE2EUser(request, {
      name: 'Literal_100%\\Account',
      email: `e2e-${suffix}-literal@example.test`,
    });
    const decoy = await registerE2EUser(request, {
      name: 'LiteralX100extraAccount',
      email: `e2e-${suffix}xliteral@example.test`,
    });
    await loginByForm(page, admin);
    await page.goto('/admin/users');
    const search = page.getByTestId('admin-users-search');
    const literalRow = page.getByRole('row').filter({ hasText: literal.email });
    const decoyRow = page.getByRole('row').filter({ hasText: decoy.email });
    await expect(literalRow).toBeVisible();
    await expect(decoyRow).toBeVisible();

    for (const query of ['_', '%', '\\', literal.email]) {
      const response = page.waitForResponse(
        (result) =>
          result.request().method() === 'GET' &&
          result.url().includes('/_serverFn/')
      );
      await search.fill(query);
      expect((await response).ok()).toBeTruthy();
      await expect(literalRow).toBeVisible();
      await expect(decoyRow).toHaveCount(0);
    }

    const response = page.waitForResponse(
      (result) =>
        result.request().method() === 'GET' &&
        result.url().includes('/_serverFn/')
    );
    await search.fill('literal');
    expect((await response).ok()).toBeTruthy();
    await expect(literalRow).toBeVisible();
    await expect(decoyRow).toBeVisible();
  } finally {
    await cleanupE2EUsers(request);
  }
});
