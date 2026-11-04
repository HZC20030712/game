import { expect, test, type Page } from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';

type ListResource = 'files' | 'apikeys' | 'users';

async function listPathname(page: Page, resource: ListResource) {
  if (resource === 'apikeys') return '/api/auth/api-key/list';
  return page.evaluate(async (resource) => {
    // Resolve the dev server's actual function URL rather than hardcoding hashes
    // or intercepting unrelated server functions used by the page.
    const moduleUrl =
      resource === 'files' ? '/src/api/user-files.ts' : '/src/api/users.ts';
    const api = await import(/* @vite-ignore */ moduleUrl);
    const list = resource === 'files' ? api.listUserFiles : api.listUsers;
    return new URL(list.url, location.origin).pathname;
  }, resource);
}

async function createFile(page: Page, name: string) {
  await page.getByTestId('file-upload-trigger').click();
  const dialog = page.getByTestId('file-upload-dialog');
  await dialog.locator('#file-input').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from('List error recovery fixture'),
  });
  await dialog.getByTestId('file-upload-submit').click();
  await expect(dialog).toHaveCount(0);
}

async function createKey(page: Page, name: string) {
  await page.getByTestId('api-key-create-trigger').click();
  const dialog = page.getByTestId('api-key-create-dialog');
  await dialog.locator('#key-name').fill(name);
  await dialog.getByTestId('api-key-create-submit').click();
  const secret = page.getByTestId('api-key-secret-dialog');
  await expect(secret).toBeVisible();
  await secret.getByTestId('api-key-secret-done').click();
}

async function refreshOnFocus(page: Page) {
  await page.evaluate(() => {
    // React Query listens on window for this browser event. Keep the same
    // document and QueryClient so this exercises a refetch with cached data.
    const descriptor = Object.getOwnPropertyDescriptor(
      document,
      'visibilityState'
    );
    try {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
      });
      window.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
      window.dispatchEvent(new Event('visibilitychange'));
    } finally {
      if (descriptor) {
        Object.defineProperty(document, 'visibilityState', descriptor);
      } else {
        Reflect.deleteProperty(document, 'visibilityState');
      }
    }
  });
}

test.describe('list error recovery', () => {
  test.beforeEach(async ({ request }) => {
    await cleanupE2EUsers(request);
  });

  test.afterEach(async ({ request }) => {
    await cleanupE2EUsers(request);
  });

  for (const resource of ['files', 'apikeys', 'users'] as const) {
    test(`${resource}: initial failures recover and background failures retain data`, async ({
      page,
      request,
    }) => {
      // Each injected failure allows the normal query retry schedule to finish.
      test.setTimeout(120_000);
      const user = await registerE2EUser(request, {
        role: resource === 'users' ? 'admin' : 'user',
      });
      await loginByForm(page, user);
      const route =
        resource === 'users' ? '/admin/users' : `/settings/${resource}`;
      await page.goto(route);
      const value =
        resource === 'users'
          ? user.email
          : `e2e-list-${Date.now()}${resource === 'files' ? '.txt' : ''}`;
      if (resource === 'files') await createFile(page, value);
      if (resource === 'apikeys') await createKey(page, value);
      const row = page.getByRole('row').filter({ hasText: value });
      await expect(row).toBeVisible();
      const pathname = await listPathname(page, resource);
      let failure: number | 'network' | undefined;
      await page.route(
        (url) => url.pathname === pathname,
        async (intercepted) => {
          if (intercepted.request().method() !== 'GET' || !failure) {
            return intercepted.continue();
          }
          if (failure === 'network') return intercepted.abort('failed');
          await intercepted.fulfill({
            status: failure,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Injected list failure' }),
          });
        }
      );
      const error = page.getByTestId('query-error');
      const retry = page.getByTestId('query-retry');
      const successfulList = () =>
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === pathname &&
            response.request().method() === 'GET' &&
            response.status() === 200
        );

      for (const [status, kind] of [
        [500, 'load'],
        [401, 'unauthorized'],
        [403, 'forbidden'],
      ] as const) {
        failure = status;
        // Reload discards cached query data while retaining the real fixture
        // and authenticated session. This must take the initial-error path.
        await page.reload();
        await expect(error).toHaveAttribute('data-error-kind', kind, {
          timeout: 20_000,
        });
        await expect(retry).toBeEnabled();
        await expect(row).toHaveCount(0);
        // The sole table row is the actionable error, not an empty-result row.
        await expect(page.locator('tbody tr')).toHaveCount(1);
        await expect(
          page.locator('tbody tr').getByTestId('query-retry')
        ).toBeEnabled();

        failure = undefined;
        const recovered = successfulList();
        await retry.click();
        await recovered;
        await expect(error).toHaveCount(0);
        await expect(row).toBeVisible();
      }

      for (const backgroundFailure of [500, 'network'] as const) {
        await test.step(`background ${backgroundFailure} retains cached rows and recovers`, async () => {
          const documentStartedAt = await page.evaluate(
            () => performance.timeOrigin
          );
          failure = backgroundFailure;
          const requested = page.waitForRequest(
            (outgoing) =>
              new URL(outgoing.url()).pathname === pathname &&
              outgoing.method() === 'GET'
          );
          await refreshOnFocus(page);
          await requested;
          await expect(row).toBeVisible();
          await expect(error).toHaveAttribute('data-error-kind', 'load', {
            timeout: 20_000,
          });
          // A reload (including dev-server HMR) discards QueryClient and turns
          // this into a different, initial-load failure scenario.
          expect(
            await page.evaluate(() => performance.timeOrigin),
            'Background refetch must retain the original document'
          ).toBe(documentStartedAt);
          await expect(row).toBeVisible();
          await expect(retry).toBeEnabled();

          failure = undefined;
          const recovered = successfulList();
          await retry.click();
          await recovered;
          await expect(error).toHaveCount(0);
          await expect(row).toBeVisible();
          expect(await page.evaluate(() => performance.timeOrigin)).toBe(
            documentStartedAt
          );
        });
      }
    });
  }
});
