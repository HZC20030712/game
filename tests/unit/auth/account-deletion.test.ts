import { createClient, type Client } from '@libsql/client';
import { readFileSync, readdirSync } from 'node:fs';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin, bearer } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/libsql';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schema } from '@/db/schema';
import { account, session, user } from '@/db/auth.schema';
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
        beforeDelete: async (record) => prepareAccountDeletion(record.id),
      },
    },
    databaseHooks: accountDeletionHooks,
    plugins: [admin(), bearer()],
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

describe('Better Auth deletion endpoints', () => {
  it.each([
    'self',
    'admin',
  ] as const)('preserves credentials after %s cleanup failure and retries', async (mode) => {
    const owner = await register();
    const administrator =
      mode === 'admin' ? await register('admin@example.test', 'admin') : null;
    await insertFile(owner.id);
    await insertPayment(owner.id, 'canceled', new Date(0));
    const remove = () =>
      mode === 'admin'
        ? post('admin/remove-user', { userId: owner.id }, administrator!.cookie)
        : post('delete-user', {}, owner.cookie);
    mocks.deleteFile.mockRejectedValueOnce(new Error('storage down'));
    const failed = await remove();
    expect(failed.status).toBe(503);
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
    expect((await remove()).status).toBe(200);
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
    const response =
      mode === 'admin'
        ? await post(
            'admin/remove-user',
            { userId: owner.id },
            administrator!.cookie
          )
        : await post('delete-user', {}, owner.cookie);
    expect(response.status).toBe(409);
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
