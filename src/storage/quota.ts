import { count, eq, sql } from 'drizzle-orm';
import { websiteConfig } from '@/config/website';
import { getDb } from '@/db';
import { userFiles } from '@/db/app.schema';
import {
  DEFAULT_MAX_BYTES_PER_USER,
  DEFAULT_MAX_FILES_PER_USER,
} from '@/storage/constants';
import { ConfigurationError, UploadError } from '@/storage/types';

/** Call inside withUserMutation, and keep the lock until ownership is saved. */
export async function assertUserStorageQuota(userId: string, fileSize: number) {
  const maxFiles =
    websiteConfig.storage?.maxFilesPerUser ?? DEFAULT_MAX_FILES_PER_USER;
  const maxBytes =
    websiteConfig.storage?.maxBytesPerUser ?? DEFAULT_MAX_BYTES_PER_USER;
  if (
    !Number.isSafeInteger(maxFiles) ||
    maxFiles < -1 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < -1
  ) {
    throw new ConfigurationError(
      'Storage quotas must be -1 (unlimited) or non-negative safe integers'
    );
  }

  if (maxFiles === -1 && maxBytes === -1) return;

  const [usage] = await getDb()
    .select({
      files: count(),
      bytes: sql<number>`coalesce(sum(${userFiles.size}), 0)`.mapWith(Number),
    })
    .from(userFiles)
    .where(eq(userFiles.userId, userId));

  if (maxFiles !== -1 && usage.files >= maxFiles) {
    throw new UploadError(
      'File count limit reached. Delete an existing file before uploading.'
    );
  }
  if (maxBytes !== -1 && fileSize > maxBytes - usage.bytes) {
    throw new UploadError(
      'Storage capacity limit reached. Delete files or choose a smaller file.'
    );
  }
}
