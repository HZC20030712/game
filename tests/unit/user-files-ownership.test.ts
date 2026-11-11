import { createClient, type Client } from '@libsql/client';
import { readdirSync, readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/libsql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userFiles } from '@/db/app.schema';
import { user } from '@/db/auth.schema';
import { schema } from '@/db/schema';

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
}));
vi.mock('@/db', () => ({ getDb: mocks.getDb }));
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

describe('user file ownership', () => {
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

  it('deletes a public file only for its owner and keeps it on failure', async () => {
    const id = await seed(10, true);
    await expect(
      remove({ context: { userId: 'other' }, data: { id } })
    ).rejects.toThrow('File not found');
    expect(mocks.deleteFile).not.toHaveBeenCalled();
    mocks.deleteFile.mockRejectedValueOnce(new Error('R2 unavailable'));
    await expect(
      remove({ context: { userId: 'owner' }, data: { id } })
    ).rejects.toThrow('R2 unavailable');
    expect(await db.select().from(userFiles)).toHaveLength(1);
    await remove({ context: { userId: 'owner' }, data: { id } });
    expect(await db.select().from(userFiles)).toHaveLength(0);
  });
});
