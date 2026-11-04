import { withUserMutation } from '@/auth/account-deletion';
import { getDb } from '@/db';
import { userFiles } from '@/db/app.schema';
import { getBaseUrl } from '@/lib/urls';
import { authApiMiddleware } from '@/middlewares/auth-middleware';
import { deleteFile, uploadFile } from '@/storage';
import { assertUserStorageQuota } from '@/storage/quota';
import { StorageError, UploadError } from '@/storage/types';
import { isPublicFolder } from '@/storage/utils';
import { createServerFn } from '@tanstack/react-start';
import { and, count, desc, eq } from 'drizzle-orm';
import { z } from 'zod';

const listSchema = z.object({
  pageIndex: z.number().int().min(0),
  pageSize: z.number().int().min(1).max(100),
});

export const listUserFiles = createServerFn({ method: 'GET' })
  .validator(listSchema)
  .middleware([authApiMiddleware])
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const pageIndex = data.pageIndex;
    const pageSize = data.pageSize;
    const db = getDb();
    const where = eq(userFiles.userId, userId);

    const [totalRow] = await db
      .select({ count: count() })
      .from(userFiles)
      .where(where);
    const total = totalRow?.count ?? 0;

    const items = await db
      .select()
      .from(userFiles)
      .where(where)
      .orderBy(desc(userFiles.createdAt))
      .limit(pageSize)
      .offset(pageIndex * pageSize);

    return { items, total };
  });

const deleteSchema = z.object({ id: z.string() });

export const deleteUserFile = createServerFn({ method: 'POST' })
  .validator(deleteSchema)
  .middleware([authApiMiddleware])
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const db = getDb();
    const [row] = await db
      .select()
      .from(userFiles)
      .where(and(eq(userFiles.id, data.id), eq(userFiles.userId, userId)))
      .limit(1);

    if (!row) {
      throw new Error('File not found');
    }

    await deleteFile(row.r2Key);
    await db.delete(userFiles).where(eq(userFiles.id, data.id));
  });

const uploadSchema = z
  .custom<FormData>((v): v is FormData => v instanceof FormData)
  .transform((fd) => {
    const file = fd.get('file');
    if (!file || !(file instanceof File)) {
      throw new Error('File not provided');
    }
    const folderRaw = fd.get('folder');
    const folder = typeof folderRaw === 'string' ? folderRaw : undefined;
    const isPublicRaw = fd.get('isPublic');
    const isPublic =
      typeof isPublicRaw === 'string' ? isPublicRaw === 'true' : undefined;
    const descriptionRaw = fd.get('description');
    const description =
      typeof descriptionRaw === 'string' && descriptionRaw !== ''
        ? descriptionRaw
        : undefined;
    return {
      file,
      folder,
      isPublic,
      description,
    };
  });

export const uploadUserFile = createServerFn({ method: 'POST' })
  .validator(uploadSchema)
  .middleware([authApiMiddleware])
  .handler(async ({ data, context }) => {
    const { userId } = context;
    return withUserMutation(userId, async () => {
      try {
        await assertUserStorageQuota(userId, data.file.size);
        const requestOrigin = getBaseUrl();
        const publicFolder = isPublicFolder(data.folder);

        // Public visibility does not remove ownership: avatars must be cleaned
        // up with the account just like private files.
        const result = await uploadFile(
          data.file,
          data.file.name,
          data.file.type,
          {
            folder: data.folder,
            userId,
            requestOrigin,
          }
        );

        try {
          if (!result.metadata)
            throw new Error('Missing upload ownership metadata');
          const db = getDb();
          const now = result.metadata.uploadedAt;
          await db.insert(userFiles).values({
            id: result.metadata.id,
            userId,
            filename: result.metadata.filename,
            originalName: result.metadata.originalName,
            contentType: result.metadata.contentType,
            size: result.metadata.size,
            r2Key: result.metadata.r2Key,
            createdAt: now,
            updatedAt: now,
            isPublic: publicFolder || (data.isPublic ?? false),
            description: data.description ?? null,
          });
        } catch (error) {
          // Do not leave an untracked object after a failed ownership write.
          await deleteFile(result.key);
          throw error;
        }

        return result;
      } catch (error) {
        if (error instanceof UploadError || error instanceof StorageError) {
          throw new Error(error.message);
        }
        throw new Error('Something went wrong while uploading the file');
      }
    });
  });
