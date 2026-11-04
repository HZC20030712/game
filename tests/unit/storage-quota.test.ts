import { createClient, type Client } from '@libsql/client';
import { readdirSync, readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userFiles, userMutationLock } from '@/db/app.schema';
import { user } from '@/db/auth.schema';
import { schema } from '@/db/schema';

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
  storage: {} as { maxFilesPerUser?: number; maxBytesPerUser?: number },
}));
vi.mock('@/db', () => ({ getDb: mocks.getDb }));
vi.mock('@/config/website', () => ({
  websiteConfig: { storage: mocks.storage },
}));
vi.mock('@/storage', () => ({
  uploadFile: mocks.uploadFile,
  deleteFile: mocks.deleteFile,
}));
vi.mock('@/lib/urls', () => ({ getBaseUrl: () => 'https://example.test' }));
vi.mock('@/middlewares/auth-middleware', () => ({ authApiMiddleware: {} }));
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

import { deleteUserFile, uploadUserFile } from '@/api/user-files';

const upload = uploadUserFile as unknown as (input: {
  context: { userId: string };
  data: { file: File; folder?: string; isPublic?: boolean };
}) => Promise<{ key: string }>;
const remove = deleteUserFile as unknown as (input: {
  context: { userId: string };
  data: { id: string };
}) => Promise<void>;
let client: Client;
let db: ReturnType<typeof drizzle<typeof schema>>;

beforeEach(async () => {
  vi.resetAllMocks();
  mocks.storage.maxFilesPerUser = 2;
  mocks.storage.maxBytesPerUser = 10;
  client = createClient({ url: ':memory:' });
  db = drizzle(client, { schema });
  const directory = new URL('../../src/db/migrations/', import.meta.url);
  for (const name of readdirSync(directory)
    .filter((n) => n.endsWith('.sql'))
    .sort()) {
    await client.executeMultiple(
      readFileSync(new URL(name, directory), 'utf8')
    );
  }
  await db.insert(user).values([
    { id: 'owner', name: 'Owner', email: 'owner@example.test' },
    { id: 'other', name: 'Other', email: 'other@example.test' },
  ]);
  mocks.getDb.mockReturnValue(db);
  mocks.deleteFile.mockResolvedValue(undefined);
  mocks.uploadFile.mockImplementation(
    async (
      file: File | Buffer,
      filename: string,
      contentType: string,
      options: { userId: string; folder?: string }
    ) => {
      const id = crypto.randomUUID();
      const key = `${options.folder ?? 'userfiles'}/${options.userId}/${id}-${filename}`;
      return {
        key,
        url: `https://example.test/api/storage/file?key=${encodeURIComponent(key)}`,
        metadata: {
          id,
          userId: options.userId,
          filename,
          originalName: filename,
          contentType,
          size: file instanceof File ? file.size : file.byteLength,
          r2Key: key,
          uploadedAt: new Date(),
        },
      };
    }
  );
});
afterEach(() => client.close());

function send(size: number, folder?: string, userId = 'owner') {
  return upload({
    context: { userId },
    data: {
      file: new File([new Uint8Array(size)], 'fixture.png', {
        type: 'image/png',
      }),
      folder,
    },
  });
}

async function seed(size: number, isPublic: boolean, userId = 'owner') {
  const id = crypto.randomUUID();
  await db.insert(userFiles).values({
    id,
    userId,
    filename: 'fixture.png',
    originalName: 'fixture.png',
    r2Key: `${isPublic ? 'avatars' : 'userfiles'}/${userId}/${id}.png`,
    contentType: 'image/png',
    size,
    isPublic,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return id;
}

describe('shared public and private storage quotas', () => {
  it('defaults omitted quotas to unlimited while preserving ownership', async () => {
    delete mocks.storage.maxFilesPerUser;
    delete mocks.storage.maxBytesPerUser;
    // Metadata only: exceed the former 100-file / 100-MiB defaults.
    for (let index = 0; index < 100; index++) {
      await seed(1024 * 1024, index % 2 === 0);
    }
    await send(1, 'avatars');
    expect(await db.select().from(userFiles)).toHaveLength(101);
    expect(mocks.uploadFile).toHaveBeenCalledOnce();
  });

  it('records the authenticated owner and public visibility of an avatar', async () => {
    await send(5, 'avatars');
    expect((await db.select().from(userFiles))[0]).toMatchObject({
      userId: 'owner',
      isPublic: true,
      size: 5,
    });
    expect(mocks.uploadFile).toHaveBeenCalledWith(
      expect.anything(),
      'fixture.png',
      'image/png',
      expect.objectContaining({ userId: 'owner' })
    );
  });

  it.each([
    undefined,
    'avatars',
    'avatars/nested',
  ])('counts all files when uploading to %s', async (folder) => {
    await seed(1, true);
    await seed(1, false);
    await expect(send(1, folder)).rejects.toThrow('File count limit reached');
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(await db.select().from(userMutationLock)).toEqual([]);
  });

  it.each([
    true,
    false,
  ])('counts existing bytes for isPublic=%s and allows the exact limit', async (isPublic) => {
    await seed(6, isPublic);
    await expect(send(5, 'avatars')).rejects.toThrow(
      'Storage capacity limit reached'
    );
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    await send(4, 'avatars');
    expect(
      (await db.select().from(userFiles)).reduce(
        (total, row) => total + row.size,
        0
      )
    ).toBe(10);
  });

  it('does not charge another user for public files', async () => {
    await seed(10, true, 'other');
    await seed(10, false, 'other');
    await send(10, 'avatars');
    expect(mocks.uploadFile).toHaveBeenCalledOnce();
  });

  it('releases capacity only after successful owner deletion', async () => {
    const id = await seed(10, true);
    await expect(
      remove({ context: { userId: 'other' }, data: { id } })
    ).rejects.toThrow('File not found');
    expect(mocks.deleteFile).not.toHaveBeenCalled();
    mocks.deleteFile.mockRejectedValueOnce(new Error('R2 unavailable'));
    await expect(
      remove({ context: { userId: 'owner' }, data: { id } })
    ).rejects.toThrow('R2 unavailable');
    await expect(send(1)).rejects.toThrow('Storage capacity limit reached');
    await remove({ context: { userId: 'owner' }, data: { id } });
    await send(10, 'avatars');
    expect(await db.select().from(userFiles)).toHaveLength(1);
  });

  it('holds the mutation lock across quota checking and ownership persistence', async () => {
    mocks.storage.maxFilesPerUser = 1;
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const normalUpload = mocks.uploadFile.getMockImplementation()!;
    mocks.uploadFile.mockImplementationOnce(async (...args: unknown[]) => {
      entered();
      await pending;
      return normalUpload(...args);
    });
    const first = send(1, 'avatars');
    await started;
    try {
      await expect(send(1)).rejects.toMatchObject({
        body: { code: 'ACCOUNT_OPERATION_IN_PROGRESS' },
      });
    } finally {
      release();
      await first;
    }
    await expect(send(1)).rejects.toThrow('File count limit reached');
    expect(mocks.uploadFile).toHaveBeenCalledOnce();
    expect(
      await db.select().from(userFiles).where(eq(userFiles.userId, 'owner'))
    ).toHaveLength(1);
  });

  it('blocks uploads when the file allowance is zero', async () => {
    mocks.storage.maxFilesPerUser = 0;
    await expect(send(0, 'avatars')).rejects.toThrow(
      'File count limit reached'
    );
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it('allows unlimited file count while enforcing the byte limit', async () => {
    mocks.storage.maxFilesPerUser = -1;
    await seed(1, true);
    await seed(1, false);
    await send(8, 'avatars');
    expect(await db.select().from(userFiles)).toHaveLength(3);
    await expect(send(1)).rejects.toThrow('Storage capacity limit reached');
  });

  it('allows unlimited bytes while enforcing the file count', async () => {
    mocks.storage.maxBytesPerUser = -1;
    await seed(20, false);
    await send(20, 'avatars');
    await expect(send(1)).rejects.toThrow('File count limit reached');
  });

  it('allows both quotas to be unlimited and still records ownership', async () => {
    mocks.storage.maxFilesPerUser = -1;
    mocks.storage.maxBytesPerUser = -1;
    await seed(20, true);
    await seed(20, false);
    await send(20, 'avatars');
    const files = await db.select().from(userFiles);
    expect(files).toHaveLength(3);
    expect(files.every((file) => file.userId === 'owner')).toBe(true);
  });

  it('preserves a zero byte allowance when file count is unlimited', async () => {
    mocks.storage.maxFilesPerUser = -1;
    mocks.storage.maxBytesPerUser = 0;
    await expect(send(1)).rejects.toThrow('Storage capacity limit reached');
    await send(0);
    expect(mocks.uploadFile).toHaveBeenCalledOnce();
  });

  it.each([
    -2,
    NaN,
    Infinity,
    1.5,
  ])('rejects invalid quota configuration: %s', async (limit) => {
    mocks.storage.maxBytesPerUser = limit;
    await expect(send(1)).rejects.toThrow(
      'Storage quotas must be -1 (unlimited) or non-negative safe integers'
    );
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });
});
