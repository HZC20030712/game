import { createClient, type Client } from '@libsql/client';
import { readFileSync, readdirSync } from 'node:fs';
import { apiKey } from '@better-auth/api-key';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware } from 'better-auth/api';
import { admin, bearer } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/libsql';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schema } from '@/db/schema';
import { account, apikey, session, user, verification } from '@/db/auth.schema';
import type { SendEmailResult, SendTemplateParams } from '@/mail/types';
import {
  payment,
  userFiles,
  accountCheckout,
  accountDeletion,
  userMutationLock,
} from '@/db/app.schema';

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  deleteFile: vi.fn(),
  uploadFile: vi.fn(),
  send: vi.fn<(params: SendTemplateParams) => Promise<SendEmailResult>>(),
  prepareDeletion: vi.fn(),
}));
vi.mock('@/db', () => ({ getDb: mocks.getDb }));
vi.mock('@/storage', () => ({
  deleteFile: mocks.deleteFile,
  uploadFile: mocks.uploadFile,
}));
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = {
      validator: () => builder,
      middleware: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock('@/middlewares/auth-middleware', () => ({ authApiMiddleware: {} }));
vi.mock('@/lib/urls', () => ({ getBaseUrl: () => 'http://localhost:3000' }));

import {
  createDeleteAccountVerification,
  finishDeleteAccountVerification,
  requireDeleteAccountPost,
} from '@/auth/delete-account-verification';
import {
  accountDeletionHooks,
  blocksAccountDeletion,
  prepareAccountDeletion,
  withUserMutation,
} from '@/auth/account-deletion';
let client: Client;
let db: ReturnType<typeof drizzle<typeof schema>>;
let auth: ReturnType<typeof setupAuth>;
const baseURL = 'http://localhost:3000';
const password = 'test-account-password-123';

function setupAuth() {
  return betterAuth({
    baseURL,
    secret: 'local-auth-boundary-test-secret-at-least-32-chars',
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    rateLimit: { enabled: false },
    session: { cookieCache: { enabled: true, maxAge: 3600 }, freshAge: 900 },
    emailAndPassword: { enabled: true },
    user: {
      deleteUser: {
        enabled: true,
        ...createDeleteAccountVerification(mocks.send),
        beforeDelete: async (record) => mocks.prepareDeletion(record.id),
      },
    },
    hooks: {
      before: createAuthMiddleware(requireDeleteAccountPost),
      after: createAuthMiddleware(finishDeleteAccountVerification),
    },
    databaseHooks: accountDeletionHooks,
    plugins: [admin(), bearer(), apiKey()],
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  client = createClient({ url: ':memory:' });
  db = drizzle(client, { schema });
  const directory = new URL('../../../src/db/migrations/', import.meta.url);
  for (const name of readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    await client.executeMultiple(
      readFileSync(new URL(name, directory), 'utf8')
    );
  }
  await client.execute('PRAGMA foreign_keys = ON');
  mocks.getDb.mockReturnValue(db);
  mocks.deleteFile.mockResolvedValue(undefined);
  mocks.send.mockResolvedValue({ success: true });
  mocks.prepareDeletion.mockImplementation(prepareAccountDeletion);
  auth = setupAuth();
});
afterEach(() => client.close());

function post(path: string, body: unknown, cookie = '') {
  return auth.handler(
    new Request(`${baseURL}/api/auth/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseURL,
        Cookie: cookie,
      },
      body: JSON.stringify(body),
    })
  );
}
function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
}
async function register(email = 'owner@example.test', role = 'user') {
  const response = await post('sign-up/email', {
    email,
    password,
    name: 'Account Owner',
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { user: { id: string } };
  await db
    .update(user)
    .set({ emailVerified: true, role })
    .where(eq(user.id, body.user.id));
  const signedIn = await post('sign-in/email', { email, password });
  expect(signedIn.status).toBe(200);
  return { id: body.user.id as string, cookie: cookies(signedIn), email };
}
async function requestDeletionToken(
  owner: Awaited<ReturnType<typeof register>>,
  body: { password?: string } = {}
) {
  const attempts = mocks.send.mock.calls.length;
  const response = await post('delete-user', body, owner.cookie);
  expect(response.status).toBe(200);
  expect(mocks.send).toHaveBeenCalledTimes(attempts + 1);
  const params = mocks.send.mock.calls.at(-1)![0];
  expect(params).toMatchObject({
    to: owner.email,
    template: 'deleteAccount',
    context: { name: 'Account Owner' },
  });
  const url = new URL(String(params.context.url));
  expect(url.origin).toBe(baseURL);
  expect(url.pathname).toBe('/delete-account');
  const token = url.searchParams.get('token');
  expect(token).toBeTruthy();
  return token!;
}

async function expectUntouched(ownerIds: string[]) {
  expect(mocks.prepareDeletion).not.toHaveBeenCalled();
  expect(mocks.deleteFile).not.toHaveBeenCalled();
  expect(await db.select().from(accountDeletion)).toEqual([]);
  expect(await db.select().from(userMutationLock)).toEqual([]);
  for (const id of ownerIds) {
    expect(await db.select().from(user).where(eq(user.id, id))).toHaveLength(1);
    expect(
      await db.select().from(account).where(eq(account.userId, id))
    ).toHaveLength(1);
    expect(
      (await db.select().from(session).where(eq(session.userId, id))).length
    ).toBeGreaterThan(0);
    expect(
      await db.select().from(userFiles).where(eq(userFiles.userId, id))
    ).toHaveLength(1);
  }
}

async function insertFile(
  userId: string,
  key = `userfiles/${userId}/owned.txt`
) {
  await db.insert(userFiles).values({
    id: crypto.randomUUID(),
    userId,
    filename: 'owned.txt',
    originalName: 'owned.txt',
    contentType: 'text/plain',
    size: 5,
    r2Key: key,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}
async function insertPayment(
  userId: string,
  status: typeof payment.$inferSelect.status,
  periodEnd: Date | null = null
) {
  await db.insert(payment).values({
    id: crypto.randomUUID(),
    userId,
    customerId: 'customer',
    subscriptionId: 'subscription',
    priceId: 'price',
    type: 'subscription',
    status,
    periodEnd,
    paid: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

describe('account deletion lifecycle', () => {
  it.each([
    'active',
    'trialing',
    'past_due',
    'unpaid',
    'paused',
    'incomplete',
    'processing',
  ] as const)('blocks %s subscriptions before recording deletion or touching files', async (status) => {
    const owner = await register();
    await insertFile(owner.id);
    await insertPayment(owner.id, status);
    await expect(prepareAccountDeletion(owner.id)).rejects.toMatchObject({
      body: { code: 'ACCOUNT_HAS_OPEN_SUBSCRIPTION' },
    });
    expect(await db.select().from(accountDeletion)).toEqual([]);
    expect(mocks.deleteFile).not.toHaveBeenCalled();
  });

  it('requires a canceled subscription period to have ended', () => {
    expect(
      blocksAccountDeletion({
        type: 'subscription',
        status: 'canceled',
        periodEnd: new Date(Date.now() + 60000),
        trialEnd: null,
      })
    ).toBe(true);
    expect(
      blocksAccountDeletion({
        type: 'subscription',
        status: 'canceled',
        periodEnd: new Date(0),
        trialEnd: null,
      })
    ).toBe(false);
  });

  it('serializes deletion against the entire in-flight upload and blocks later writes', async () => {
    const owner = await register();
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const mutation = withUserMutation(owner.id, async () => {
      entered();
      await wait;
      await insertFile(owner.id);
    });
    await started;
    await expect(prepareAccountDeletion(owner.id)).rejects.toMatchObject({
      body: { code: 'ACCOUNT_OPERATION_IN_PROGRESS' },
    });
    release();
    await mutation;
    await prepareAccountDeletion(owner.id);
    expect(mocks.deleteFile).toHaveBeenCalledWith(
      `userfiles/${owner.id}/owned.txt`
    );
    const write = vi.fn();
    await expect(withUserMutation(owner.id, write)).rejects.toMatchObject({
      body: { code: 'ACCOUNT_UNAVAILABLE' },
    });
    expect(write).not.toHaveBeenCalled();
    expect(await db.select().from(userMutationLock)).toEqual([]);
  });

  it('persists the manifest before cleanup; failure preserves ownership and is retryable', async () => {
    const owner = await register();
    const other = await register('other@example.test');
    await insertFile(owner.id);
    await insertFile(other.id);
    await db
      .update(user)
      .set({ image: `${baseURL}/api/storage/file?key=avatars/other.png` })
      .where(eq(user.id, owner.id));
    await insertPayment(owner.id, 'canceled', new Date(0));
    mocks.deleteFile.mockImplementationOnce(async () => {
      const [manifest] = await db.select().from(accountDeletion);
      expect(manifest.status).toBe('pending');
      expect(manifest.billingRecords[0].customerId).toBe('customer');
      throw new Error('storage unavailable');
    });
    await expect(prepareAccountDeletion(owner.id)).rejects.toMatchObject({
      body: { code: 'ACCOUNT_CLEANUP_PENDING' },
    });
    expect(
      await db.select().from(user).where(eq(user.id, owner.id))
    ).toHaveLength(1);
    expect(
      await db.select().from(userFiles).where(eq(userFiles.userId, owner.id))
    ).toHaveLength(1);
    mocks.deleteFile.mockResolvedValue(undefined);
    await prepareAccountDeletion(owner.id);
    expect(
      mocks.deleteFile.mock.calls.every(
        ([key]) => key === `userfiles/${owner.id}/owned.txt`
      )
    ).toBe(true);
    expect((await db.select().from(accountDeletion))[0].status).toBe('ready');
  });
});

it('resumes cleanup after the last checkpoint instead of repeating deleted keys', async () => {
  const owner = await register();
  await insertFile(owner.id, `userfiles/${owner.id}/first.txt`);
  await insertFile(owner.id, `userfiles/${owner.id}/second.txt`);
  mocks.deleteFile
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('request budget exhausted'));
  await expect(prepareAccountDeletion(owner.id)).rejects.toMatchObject({
    body: { code: 'ACCOUNT_CLEANUP_PENDING' },
  });
  const [manifest] = await db.select().from(accountDeletion);
  expect(manifest.fileKeys).toHaveLength(1);
  const remaining = manifest.fileKeys[0];
  mocks.deleteFile.mockClear().mockResolvedValue(undefined);
  await prepareAccountDeletion(owner.id);
  expect(mocks.deleteFile).toHaveBeenCalledExactlyOnceWith(remaining);
  expect((await db.select().from(accountDeletion))[0].fileKeys).toEqual([]);
});

describe('Better Auth deletion verification', () => {
  it.each([
    {},
    { password },
  ])('only sends mail for a signed-in request with %j', async (body) => {
    const owner = await register();
    await insertFile(owner.id);
    const startedAt = Date.now();
    const token = await requestDeletionToken(owner, body);
    const [stored] = await db
      .select()
      .from(verification)
      .where(eq(verification.identifier, `delete-account-${token}`));
    expect(stored.value).toBe(owner.id);
    expect(stored.expiresAt.getTime()).toBeGreaterThanOrEqual(
      startedAt + 900_000
    );
    expect(stored.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 900_000
    );
    expect(
      createDeleteAccountVerification(mocks.send).deleteTokenExpiresIn
    ).toBe(900);
    await expectUntouched([owner.id]);
  });

  it('requires a session even when a valid deletion token is supplied', async () => {
    const owner = await register();
    await insertFile(owner.id);
    const token = await requestDeletionToken(owner);
    mocks.send.mockClear();
    for (const body of [{}, { token }]) {
      expect((await post('delete-user', body)).status).toBe(401);
    }
    expect(mocks.send).not.toHaveBeenCalled();
    await expectUntouched([owner.id]);
    expect((await post('delete-user', { token }, owner.cookie)).status).toBe(
      200
    );
  });

  it.each([
    'invalid',
    'expired',
    'another user',
  ] as const)('rejects an %s token without preparing or cleaning either account', async (kind) => {
    const owner = await register();
    const other = await register('other@example.test');
    await insertFile(owner.id);
    await insertFile(other.id);
    let token = 'invalid-deletion-token';
    if (kind !== 'invalid') {
      token = await requestDeletionToken(kind === 'expired' ? owner : other);
    }
    if (kind === 'expired') {
      await db
        .update(verification)
        .set({ expiresAt: new Date(Date.now() - 1_000) })
        .where(eq(verification.identifier, `delete-account-${token}`));
    }
    mocks.send.mockClear();
    const response = await post('delete-user', { token }, owner.cookie);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'INVALID_TOKEN' });
    expect(mocks.send).not.toHaveBeenCalled();
    await expectUntouched([owner.id, other.id]);
  });

  it.each([
    'failure result',
    'exception',
  ] as const)('returns 503 and preserves the account when mail delivery ends in %s', async (failure) => {
    const owner = await register();
    await insertFile(owner.id);
    if (failure === 'failure result') {
      mocks.send.mockResolvedValue({ success: false, error: 'unavailable' });
    } else {
      mocks.send.mockRejectedValue(new Error('provider unavailable'));
    }
    const response = await post('delete-user', {}, owner.cookie);
    // Keep checking preservation and recovery if the HTTP error is swallowed.
    expect.soft(response.status).toBe(503);
    expect(mocks.send).toHaveBeenCalledTimes(3);
    const [first] = mocks.send.mock.calls[0];
    for (const [params] of mocks.send.mock.calls) {
      expect(params).toEqual(first);
    }
    await expectUntouched([owner.id]);
    mocks.send.mockResolvedValue({ success: true });
    const token = await requestDeletionToken(owner);
    expect((await post('delete-user', { token }, owner.cookie)).status).toBe(
      200
    );
  });

  it('isolates delivery errors between concurrent account deletion requests', async () => {
    const owner = await register();
    const other = await register('other@example.test');
    await insertFile(owner.id);
    await insertFile(other.id);
    const recipients = new Set<string>();
    let release!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.send.mockImplementation(async ({ to }) => {
      recipients.add(to);
      if (recipients.size === 2) release();
      await bothStarted;
      return { success: to === owner.email };
    });

    const [accepted, failed] = await Promise.all([
      post('delete-user', {}, owner.cookie),
      post('delete-user', {}, other.cookie),
    ]);
    expect(accepted.status).toBe(200);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({
      code: 'AUTH_EMAIL_SEND_FAILED',
    });
    const ownerDeliveries = mocks.send.mock.calls
      .map(([params]) => params)
      .filter(({ to }) => to === owner.email);
    const otherDeliveries = mocks.send.mock.calls
      .map(([params]) => params)
      .filter(({ to }) => to === other.email);
    expect(ownerDeliveries).toHaveLength(1);
    expect(otherDeliveries).toHaveLength(3);
    await expectUntouched([owner.id, other.id]);

    const token = new URL(
      String(ownerDeliveries[0].context.url)
    ).searchParams.get('token');
    expect(token).toBeTruthy();
    expect((await post('delete-user', { token }, owner.cookie)).status).toBe(
      200
    );
    expect(mocks.prepareDeletion).toHaveBeenCalledExactlyOnceWith(owner.id);
    expect(mocks.deleteFile).toHaveBeenCalledExactlyOnceWith(
      `userfiles/${owner.id}/owned.txt`
    );
    expect(
      await db.select().from(user).where(eq(user.id, other.id))
    ).toHaveLength(1);
    expect(
      await db.select().from(userFiles).where(eq(userFiles.userId, other.id))
    ).toHaveLength(1);

    mocks.send.mockResolvedValue({ success: true });
    const retryToken = await requestDeletionToken(other);
    expect(
      (await post('delete-user', { token: retryToken }, other.cookie)).status
    ).toBe(200);
  });

  it('uses the same mail-token flow for a passwordless Google-linked account', async () => {
    const owner = await register();
    // This exercises the deletion boundary with an existing session, not Google login.
    await db
      .update(account)
      .set({ providerId: 'google', accountId: 'google-owner', password: null })
      .where(eq(account.userId, owner.id));
    await insertFile(owner.id);
    const token = await requestDeletionToken(owner);
    await expectUntouched([owner.id]);
    expect((await post('delete-user', { token }, owner.cookie)).status).toBe(
      200
    );
    expect(mocks.prepareDeletion).toHaveBeenCalledExactlyOnceWith(owner.id);
    expect(mocks.deleteFile).toHaveBeenCalledExactlyOnceWith(
      `userfiles/${owner.id}/owned.txt`
    );
    expect(await db.select().from(user).where(eq(user.id, owner.id))).toEqual(
      []
    );
    expect(await db.select().from(account)).toEqual([]);
    expect(await db.select().from(session)).toEqual([]);
    expect((await db.select().from(accountDeletion))[0].status).toBe(
      'completed'
    );
  });

  it('clears session cookies and signs out after a successful token POST', async () => {
    const owner = await register();
    const token = await requestDeletionToken(owner);
    const response = await post('delete-user', { token }, owner.cookie);
    expect(response.status).toBe(200);
    expect(await db.select().from(user).where(eq(user.id, owner.id))).toEqual(
      []
    );
    expect(
      await db.select().from(session).where(eq(session.userId, owner.id))
    ).toEqual([]);

    const cookieJar = new Map(
      owner.cookie.split('; ').map((cookie) => {
        const separator = cookie.indexOf('=');
        return [cookie.slice(0, separator), cookie.slice(separator + 1)];
      })
    );
    // The signed-in client holds both cookies before receiving the deletion response.
    expect([...cookieJar.keys()]).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/session_token$/),
        expect.stringMatching(/session_data$/),
      ])
    );
    const responseCookies = response.headers.getSetCookie().map((header) => {
      const [pair, ...attributes] = header
        .split(';')
        .map((part) => part.trim());
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      const maxAge = attributes.find((part) => /^max-age=/i.test(part));
      const expires = attributes.find((part) => /^expires=/i.test(part));
      const expired = maxAge
        ? Number(maxAge.slice('max-age='.length)) <= 0
        : Boolean(
            expires &&
              Date.parse(expires.slice('expires='.length)) <= Date.now()
          );
      if (expired) cookieJar.delete(name);
      else cookieJar.set(name, value);
      return { name, expired };
    });
    expect.soft(responseCookies).toEqual(
      expect.arrayContaining([
        { name: expect.stringMatching(/session_token$/), expired: true },
        { name: expect.stringMatching(/session_data$/), expired: true },
      ])
    );
    const currentSession = await auth.handler(
      new Request(`${baseURL}/api/auth/get-session`, {
        headers: {
          Cookie: [...cookieJar]
            .map(([name, value]) => `${name}=${value}`)
            .join('; '),
        },
      })
    );
    expect(currentSession.status).toBe(200);
    expect(await currentSession.json()).toBeNull();
  });

  it('blocks a direct GET callback without consuming the token, then allows POST', async () => {
    const owner = await register();
    const other = await register('other@example.test');
    await insertFile(owner.id);
    await insertFile(other.id);
    const token = await requestDeletionToken(owner);
    const response = await auth.handler(
      new Request(`${baseURL}/api/auth/delete-user/callback?token=${token}`, {
        headers: { Cookie: owner.cookie },
      })
    );
    expect(response.status).toBe(405);
    expect(await response.json()).toMatchObject({
      code: 'DELETE_ACCOUNT_REQUIRES_POST',
    });
    await expectUntouched([owner.id, other.id]);
    expect(
      await db
        .select()
        .from(verification)
        .where(eq(verification.identifier, `delete-account-${token}`))
    ).toHaveLength(1);
    expect((await post('delete-user', { token }, owner.cookie)).status).toBe(
      200
    );
    expect(mocks.prepareDeletion).toHaveBeenCalledExactlyOnceWith(owner.id);
    expect(mocks.deleteFile).toHaveBeenCalledExactlyOnceWith(
      `userfiles/${owner.id}/owned.txt`
    );
    expect(await db.select().from(user).where(eq(user.id, owner.id))).toEqual(
      []
    );
    expect(
      await db
        .select()
        .from(verification)
        .where(eq(verification.identifier, `delete-account-${token}`))
    ).toEqual([]);

    mocks.prepareDeletion.mockClear();
    mocks.deleteFile.mockClear();
    expect(
      (await post('delete-user', { token }, owner.cookie)).status
    ).toBeGreaterThanOrEqual(400);
    const replay = await post('delete-user', { token }, other.cookie);
    expect(replay.status).toBe(404);
    expect(await replay.json()).toMatchObject({ code: 'INVALID_TOKEN' });
    expect(mocks.prepareDeletion).not.toHaveBeenCalled();
    expect(mocks.deleteFile).not.toHaveBeenCalled();
    expect(
      await db.select().from(user).where(eq(user.id, other.id))
    ).toHaveLength(1);
    expect(
      await db.select().from(userFiles).where(eq(userFiles.userId, other.id))
    ).toHaveLength(1);
    const manifests = await db.select().from(accountDeletion);
    expect(manifests).toHaveLength(1);
    expect(manifests[0]).toMatchObject({
      userId: owner.id,
      status: 'completed',
    });
  });
});

describe('Better Auth deletion endpoints', () => {
  it.each([
    'self',
    'admin',
  ] as const)('removes only the deleted account API keys after %s deletion', async (mode) => {
    const owner = await register();
    const other = await register('other@example.test');
    const administrator =
      mode === 'admin' ? await register('admin@example.test', 'admin') : null;
    const createKey = async (cookie: string) => {
      const response = await post(
        'api-key/create',
        { name: 'Deletion key' },
        cookie
      );
      expect(response.status).toBe(200);
      return (await response.json()) as { id: string; key: string };
    };
    const ownedKey = await createKey(owner.cookie);
    const otherKey = await createKey(other.cookie);
    expect(
      await auth.api.verifyApiKey({ body: { key: ownedKey.key } })
    ).toMatchObject({ valid: true });
    const token =
      mode === 'self' ? await requestDeletionToken(owner) : undefined;
    const response =
      mode === 'admin'
        ? await post(
            'admin/remove-user',
            { userId: owner.id },
            administrator!.cookie
          )
        : await post('delete-user', { token }, owner.cookie);
    expect(response.status).toBe(200);
    // Verify the installed plugin rejects the original secret after deletion.
    expect(
      await auth.api.verifyApiKey({ body: { key: ownedKey.key } })
    ).toMatchObject({ valid: false });
    expect(
      await db.select().from(apikey).where(eq(apikey.referenceId, owner.id))
    ).toEqual([]);
    expect(
      await db.select().from(apikey).where(eq(apikey.id, otherKey.id))
    ).toHaveLength(1);
    expect(
      await auth.api.verifyApiKey({ body: { key: otherKey.key } })
    ).toMatchObject({ valid: true });
  });

  it.each([
    'self',
    'admin',
  ] as const)('preserves credentials after %s cleanup failure and retries', async (mode) => {
    const owner = await register();
    const administrator =
      mode === 'admin' ? await register('admin@example.test', 'admin') : null;
    await insertFile(owner.id);
    await insertPayment(owner.id, 'canceled', new Date(0));
    const keyResponse = await post(
      'api-key/create',
      { name: 'Cleanup retry key' },
      owner.cookie
    );
    expect(keyResponse.status).toBe(200);
    const ownedKey = (await keyResponse.json()) as { id: string; key: string };
    let token = mode === 'self' ? await requestDeletionToken(owner) : undefined;
    const remove = () =>
      mode === 'admin'
        ? post('admin/remove-user', { userId: owner.id }, administrator!.cookie)
        : post('delete-user', { token }, owner.cookie);
    mocks.deleteFile.mockRejectedValueOnce(new Error('storage down'));
    const failed = await remove();
    expect(failed.status).toBe(503);
    expect(
      await auth.api.verifyApiKey({ body: { key: ownedKey.key } })
    ).toMatchObject({ valid: true });
    expect(
      await db.select().from(apikey).where(eq(apikey.id, ownedKey.id))
    ).toHaveLength(1);
    expect(
      await db.select().from(account).where(eq(account.userId, owner.id))
    ).toHaveLength(1);
    expect(
      await db.select().from(userFiles).where(eq(userFiles.userId, owner.id))
    ).toHaveLength(1);
    const sessions = await db
      .select()
      .from(session)
      .where(eq(session.userId, owner.id));
    if (mode === 'admin') expect(sessions).toHaveLength(0);
    else expect(sessions.length).toBeGreaterThan(0);
    expect(
      (await post('sign-in/email', { email: owner.email, password })).status
    ).toBe(200);
    if (mode === 'self') {
      const preparations = mocks.prepareDeletion.mock.calls.length;
      const cleanups = mocks.deleteFile.mock.calls.length;
      const replay = await remove();
      expect(replay.status).toBe(404);
      expect(await replay.json()).toMatchObject({ code: 'INVALID_TOKEN' });
      expect(mocks.prepareDeletion).toHaveBeenCalledTimes(preparations);
      expect(mocks.deleteFile).toHaveBeenCalledTimes(cleanups);
      expect(
        await db.select().from(user).where(eq(user.id, owner.id))
      ).toHaveLength(1);
      const previousToken = token;
      token = await requestDeletionToken(owner);
      expect(token).not.toBe(previousToken);
      expect(mocks.prepareDeletion).toHaveBeenCalledTimes(preparations);
      expect(mocks.deleteFile).toHaveBeenCalledTimes(cleanups);
    }
    expect((await remove()).status).toBe(200);
    expect(
      await auth.api.verifyApiKey({ body: { key: ownedKey.key } })
    ).toMatchObject({ valid: false });
    expect(
      await db.select().from(apikey).where(eq(apikey.id, ownedKey.id))
    ).toEqual([]);
    if (mode === 'admin') expect(mocks.send).not.toHaveBeenCalled();
    expect(
      await db.select().from(user).where(eq(user.id, owner.id))
    ).toHaveLength(0);
    expect(
      await db.select().from(payment).where(eq(payment.userId, owner.id))
    ).toHaveLength(0);
    expect(
      await db.select().from(userFiles).where(eq(userFiles.userId, owner.id))
    ).toHaveLength(0);
    const [manifest] = await db.select().from(accountDeletion);
    expect(manifest.status).toBe('completed');
    expect(manifest.fileKeys).toEqual([]);
    expect(manifest.billingRecords[0].subscriptionId).toBe('subscription');
    expect(manifest.retainUntil.getTime()).toBeGreaterThan(
      Date.now() + 89 * 86_400_000
    );
    expect(
      (await post('sign-in/email', { email: owner.email, password })).status
    ).toBe(401);
    await expect(withUserMutation(owner.id, vi.fn())).rejects.toMatchObject({
      body: { code: 'ACCOUNT_UNAVAILABLE' },
    });
  });

  it.each([
    'self',
    'admin',
  ] as const)('blocks %s removal with an open subscription', async (mode) => {
    const owner = await register();
    const administrator =
      mode === 'admin' ? await register('admin@example.test', 'admin') : null;
    await insertFile(owner.id);
    await insertPayment(owner.id, 'active');
    const token =
      mode === 'self' ? await requestDeletionToken(owner) : undefined;
    await expectUntouched([owner.id]);
    const response =
      mode === 'admin'
        ? await post(
            'admin/remove-user',
            { userId: owner.id },
            administrator!.cookie
          )
        : await post('delete-user', { token }, owner.cookie);
    expect(response.status).toBe(409);
    if (mode === 'admin') expect(mocks.send).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({
      code: 'ACCOUNT_HAS_OPEN_SUBSCRIPTION',
    });
    expect(
      await db.select().from(account).where(eq(account.userId, owner.id))
    ).toHaveLength(1);
    expect(mocks.deleteFile).not.toHaveBeenCalled();
    expect(await db.select().from(accountDeletion)).toEqual([]);
  });
});

it.each([
  'providerSessionId',
  'reference',
] as const)('requires checkout reconciliation by %s before deletion', async (match) => {
  const owner = await register();
  const other = await register('other@example.test');
  await db.insert(accountCheckout).values({
    id: 'reference',
    userId: owner.id,
    provider: 'stripe',
    providerSessionId: 'providerSessionId',
    createdAt: new Date(0),
  });
  await insertPayment(other.id, 'canceled', new Date(0));
  await db
    .update(payment)
    .set({ sessionId: match })
    .where(eq(payment.userId, other.id));
  await expect(prepareAccountDeletion(owner.id)).rejects.toMatchObject({
    body: { code: 'ACCOUNT_HAS_PENDING_CHECKOUT' },
  });
  await insertPayment(owner.id, 'canceled', new Date(0));
  await db
    .update(payment)
    .set({ sessionId: match, paid: false })
    .where(eq(payment.userId, owner.id));
  await expect(prepareAccountDeletion(owner.id)).rejects.toMatchObject({
    body: { code: 'ACCOUNT_HAS_PENDING_CHECKOUT' },
  });
  await db
    .update(payment)
    .set({ paid: true })
    .where(eq(payment.userId, owner.id));
  await prepareAccountDeletion(owner.id);
  expect((await db.select().from(accountDeletion))[0].status).toBe('ready');
});

it('allows a reconciled abandoned checkout but still checks subscriptions', async () => {
  const owner = await register();
  await db.insert(accountCheckout).values({
    id: 'reference',
    userId: owner.id,
    provider: 'stripe',
    createdAt: new Date(0),
    resolvedAt: new Date(),
  });
  await insertPayment(owner.id, 'active');
  await expect(prepareAccountDeletion(owner.id)).rejects.toMatchObject({
    body: { code: 'ACCOUNT_HAS_OPEN_SUBSCRIPTION' },
  });
  await db
    .update(payment)
    .set({ status: 'canceled' })
    .where(eq(payment.userId, owner.id));
  await prepareAccountDeletion(owner.id);
});

it('fails closed on missing end dates and protects an unexpired trial', () => {
  const record = {
    type: 'subscription',
    status: 'canceled',
    periodEnd: null,
    trialEnd: null,
  } as const;
  expect(blocksAccountDeletion({ ...record, cancelAtPeriodEnd: true })).toBe(
    true
  );
  expect(
    blocksAccountDeletion({
      ...record,
      trialEnd: new Date(Date.now() + 60_000),
    })
  ).toBe(true);
  expect(
    blocksAccountDeletion({ ...record, type: 'one_time', status: 'completed' })
  ).toBe(false);
});

describe('upload ownership during account deletion', () => {
  async function upload(userId: string) {
    const { uploadUserFile } = await import('@/api/user-files');
    const handler = uploadUserFile as unknown as (input: {
      context: { userId: string };
      data: { file: File; folder: string };
    }) => Promise<unknown>;
    return handler({
      context: { userId },
      data: {
        file: new File(['avatar'], 'avatar.png', { type: 'image/png' }),
        folder: 'avatars',
      },
    });
  }

  it('records public avatar ownership and removes it on deletion', async () => {
    const owner = await register();
    const key = `avatars/${owner.id}/avatar.png`;
    mocks.uploadFile.mockResolvedValueOnce({
      key,
      url: `${baseURL}/api/storage/file?key=${key}`,
      metadata: {
        id: crypto.randomUUID(),
        userId: owner.id,
        r2Key: key,
        filename: 'avatar.png',
        originalName: 'avatar.png',
        contentType: 'image/png',
        size: 6,
        uploadedAt: new Date(),
      },
    });
    await upload(owner.id);
    expect(mocks.uploadFile).toHaveBeenCalledWith(
      expect.anything(),
      'avatar.png',
      'image/png',
      expect.objectContaining({ userId: owner.id })
    );
    expect((await db.select().from(userFiles))[0]).toMatchObject({
      userId: owner.id,
      isPublic: true,
      r2Key: key,
    });
    await prepareAccountDeletion(owner.id);
    expect(mocks.deleteFile).toHaveBeenCalledWith(key);
  });

  it('blocks uploads after deletion preparation', async () => {
    const owner = await register();
    await prepareAccountDeletion(owner.id);
    await expect(upload(owner.id)).rejects.toMatchObject({
      body: { code: 'ACCOUNT_UNAVAILABLE' },
    });
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });
});
