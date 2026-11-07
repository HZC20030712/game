import { expect, test, type Page } from '@playwright/test';
import {
  cleanupE2EUsers,
  loginByForm,
  registerE2EUser,
} from '../fixtures/auth';
import type { E2EUser } from '../fixtures/test-data';

// Exercise the public auth client without document navigation. A full reload
// would discard QueryClient and hide the cache bug this journey must protect.
async function switchUser(page: Page, user: E2EUser) {
  await page.evaluate(async ({ email, password }) => {
    const moduleUrl = '/src/auth/client.ts';
    const { authClient } = await import(/* @vite-ignore */ moduleUrl);
    const result = await authClient.signIn.email({ email, password });
    if (result.error) throw new Error(result.error.message);
  }, user);
}

async function createFile(page: Page, name: string) {
  await page.getByTestId('file-upload-trigger').click();
  const dialog = page.getByTestId('file-upload-dialog');
  await dialog.locator('#file-input').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from('Private cache fixture'),
  });
  await dialog.getByTestId('file-upload-submit').click();
  await expect(page.getByRole('row').filter({ hasText: name })).toBeVisible();
}

async function createKey(page: Page, name: string, close = true) {
  await page.getByTestId('api-key-create-trigger').click();
  const dialog = page.getByTestId('api-key-create-dialog');
  await dialog.locator('#key-name').fill(name);
  await dialog.getByTestId('api-key-create-submit').click();
  const secret = page.getByTestId('api-key-secret-dialog');
  await expect(secret).toBeVisible();
  if (close) await secret.getByTestId('api-key-secret-done').click();
}

test.afterEach(async ({ request }) => {
  await cleanupE2EUsers(request);
});

test('same-user session refresh preserves the password form draft', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
  await loginByForm(page, user);
  await page.goto('/settings/security');
  const currentPassword = page.locator('input[name="currentPassword"]');
  const newPassword = page.locator('input[name="newPassword"]');
  await currentPassword.fill(user.password);
  await newPassword.fill('Draft-password-2026!');
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route('**/api/auth/get-session*', async (route) => {
    started();
    await held;
    await route.continue();
  });
  try {
    await page.evaluate(async () => {
      const moduleUrl = '/src/auth/client.ts';
      const { authClient } = await import(/* @vite-ignore */ moduleUrl);
      void authClient.$store.atoms.session.get().refetch();
    });
    await requested;
    await expect(currentPassword).toBeHidden();
    // Retained values prove the form stayed mounted while its layout was hidden.
    await expect(currentPassword).toHaveValue(user.password);
    await expect(newPassword).toHaveValue('Draft-password-2026!');
  } finally {
    release();
  }
  await expect(currentPassword).toBeVisible();
  await expect(currentPassword).toHaveValue(user.password);
  await expect(newPassword).toHaveValue('Draft-password-2026!');
});

for (const resource of ['files', 'apikeys'] as const) {
  test(`same-document identity switch isolates ${resource} before the new request resolves`, async ({
    page,
    request,
  }) => {
    const a = await registerE2EUser(request);
    const b = await registerE2EUser(request);
    await loginByForm(page, a);
    await page.goto(`/settings/${resource}`);
    const nameA = `private-a-${Date.now()}${resource === 'files' ? '.txt' : ''}`;
    if (resource === 'files') await createFile(page, nameA);
    else {
      await createKey(page, nameA);
      await expect(
        page.getByRole('row').filter({ hasText: nameA })
      ).toBeVisible();
    }
    await page.evaluate(() => {
      (window as unknown as { cacheDocument: string }).cacheDocument =
        'original';
    });
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const requested = new Promise<void>((resolve) => {
      started = resolve;
    });
    const pattern =
      resource === 'files' ? '**/_serverFn/**' : '**/api/auth/api-key/list*';
    await page.route(pattern, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      started();
      await hold;
      await route.continue().catch(() => {});
    });
    try {
      await switchUser(page, b);
      await requested;
      // This check runs with B's response held: A cannot act as placeholder data.
      await expect(
        page.getByRole('row').filter({ hasText: nameA })
      ).toHaveCount(0);
      expect(
        await page.evaluate(
          () => (window as unknown as { cacheDocument: string }).cacheDocument
        )
      ).toBe('original');
    } finally {
      release();
      await page.unrouteAll({ behavior: 'wait' });
    }
    const nameB = `private-b-${Date.now()}${resource === 'files' ? '.txt' : ''}`;
    if (resource === 'files') await createFile(page, nameB);
    else {
      await createKey(page, nameB);
      await expect(
        page.getByRole('row').filter({ hasText: nameB })
      ).toBeVisible();
    }
    await expect(page.getByRole('row').filter({ hasText: nameA })).toHaveCount(
      0
    );
  });
}

test('cross-tab sign-in clears the previous account key list and secret dialog', async ({
  page,
  context,
  request,
}) => {
  const a = await registerE2EUser(request);
  const b = await registerE2EUser(request);
  await loginByForm(page, a);
  await page.goto('/settings/apikeys');
  const second = await context.newPage();
  await second.goto('/settings/profile');
  const nameA = `private-secret-a-${Date.now()}`;
  await createKey(page, nameA, false);
  const dialog = page.getByTestId('api-key-secret-dialog');
  const secret = await dialog.locator('input[readonly]').inputValue();
  expect(secret).not.toBe('');
  await page.evaluate(() => {
    (window as unknown as { cacheDocument: string }).cacheDocument = 'original';
  });
  let releaseSession!: () => void;
  const heldSession = new Promise<void>((resolve) => {
    releaseSession = resolve;
  });
  let sessionRequested!: () => void;
  const sessionRequest = new Promise<void>((resolve) => {
    sessionRequested = resolve;
  });
  await page.route('**/api/auth/get-session*', async (route) => {
    sessionRequested();
    await heldSession;
    await route.continue().catch(() => {});
  });
  try {
    await switchUser(second, b);
    await sessionRequest;
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('api-key-create-trigger')).not.toBeVisible();
  } finally {
    releaseSession();
  }
  // Clearing A's UI alone does not mean the receiving tab has resolved B.
  // Wait for the confirmed identity and usable controls before creating a key.
  await expect(page.getByTestId('sidebar-user-menu-trigger')).toContainText(
    b.email
  );
  await expect(page.getByRole('row').filter({ hasText: nameA })).toHaveCount(0);
  await expect(page.getByTestId('api-key-create-trigger')).toBeVisible();
  expect(
    await page
      .locator('input')
      .evaluateAll(
        (inputs, oldSecret) =>
          inputs.some(
            (input) => (input as HTMLInputElement).value === oldSecret
          ),
        secret
      )
  ).toBe(false);
  expect(
    await page.evaluate(
      () => (window as unknown as { cacheDocument: string }).cacheDocument
    )
  ).toBe('original');
  const nameB = `private-key-b-${Date.now()}`;
  await createKey(page, nameB, false);
  const nextSecret = await dialog.locator('input[readonly]').inputValue();
  expect(nextSecret).not.toBe('');
  expect(nextSecret).not.toBe(secret);
  await dialog.getByTestId('api-key-secret-done').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: nameB })).toBeVisible();
  // A reload after identity switching must not masquerade as cache isolation
  // or silently discard the new user's one-time secret.
  expect(
    await page.evaluate(
      () => (window as unknown as { cacheDocument: string }).cacheDocument
    )
  ).toBe('original');
  await second.close();
});

test('same-user session refresh preserves pending API key creation callbacks', async ({
  page,
  request,
}) => {
  const user = await registerE2EUser(request);
  await loginByForm(page, user);
  await page.goto('/settings/apikeys');
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route('**/api/auth/api-key/create', async (route) => {
    const response = await route.fetch();
    started();
    await held;
    await route.fulfill({ response });
  });
  const name = `refresh-key-${Date.now()}`;
  try {
    await page.getByTestId('api-key-create-trigger').click();
    await page
      .getByTestId('api-key-create-dialog')
      .locator('#key-name')
      .fill(name);
    await page.getByTestId('api-key-create-submit').click();
    await requested;
    await page.evaluate(async () => {
      const moduleUrl = '/src/auth/client.ts';
      const { authClient } = await import(/* @vite-ignore */ moduleUrl);
      await authClient.$store.atoms.session.get().refetch();
    });
  } finally {
    release();
  }
  const secret = page.getByTestId('api-key-secret-dialog');
  await expect(secret).toBeVisible();
  expect(await secret.locator('input[readonly]').inputValue()).not.toBe('');
  await secret.getByTestId('api-key-secret-done').click();
  await expect(page.getByRole('row').filter({ hasText: name })).toBeVisible();
});

for (const changeUser of [false, true]) {
  test(`session revalidation hides portaled secrets and ${changeUser ? 'discards them for a new user' : 'restores them for the same user'}`, async ({
    page,
    request,
  }) => {
    const a = await registerE2EUser(request);
    const b = changeUser ? await registerE2EUser(request) : a;
    await loginByForm(page, a);
    await page.goto('/settings/apikeys');
    await createKey(page, `portal-secret-${Date.now()}`, false);
    const dialog = page.getByTestId('api-key-secret-dialog');
    const secret = await dialog.locator('input[readonly]').inputValue();
    if (changeUser) {
      // Change cookies without the app's storage signal, exercising refresh fallback.
      const response = await page
        .context()
        .request.post('/api/auth/sign-in/email', {
          headers: { origin: new URL(page.url()).origin },
          data: { email: b.email, password: b.password },
        });
      expect(response.ok()).toBe(true);
    }
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const requested = new Promise<void>((resolve) => {
      started = resolve;
    });
    await page.route('**/api/auth/get-session*', async (route) => {
      started();
      await held;
      await route.continue();
    });
    try {
      await page.evaluate(async () => {
        const moduleUrl = '/src/auth/client.ts';
        const { authClient } = await import(/* @vite-ignore */ moduleUrl);
        void authClient.$store.atoms.session.get().refetch();
      });
      await requested;
      await expect(dialog).not.toBeVisible();
      await expect(page.getByTestId('api-key-secret-done')).not.toBeVisible();
    } finally {
      release();
    }
    if (changeUser) {
      await expect(page.getByTestId('sidebar-user-menu-trigger')).toContainText(
        b.email
      );
      await expect(dialog).toHaveCount(0);
    } else {
      await expect(dialog).toBeVisible();
      expect(await dialog.locator('input[readonly]').inputValue()).toBe(secret);
      await dialog.getByTestId('api-key-secret-done').click();
      await expect(dialog).toHaveCount(0);
    }
  });
}

test('cross-tab signout removes private UI and requires authentication', async ({
  page,
  context,
  request,
}) => {
  const user = await registerE2EUser(request);
  await loginByForm(page, user);
  await page.goto('/settings/apikeys');
  const second = await context.newPage();
  await second.goto('/settings/profile');
  await createKey(page, `signout-secret-${Date.now()}`, false);
  await second.getByTestId('sidebar-user-menu-trigger').click();
  await second.getByTestId('sidebar-sign-out').click();
  await expect(page).toHaveURL(/\/auth\/login/);
  await expect(page.getByTestId('api-key-secret-dialog')).toHaveCount(0);
  await expect(page.getByTestId('api-key-create-trigger')).toHaveCount(0);
  await second.close();
});
