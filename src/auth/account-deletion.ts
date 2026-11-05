import { APIError } from 'better-auth/api';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { apikey, user } from '@/db/auth.schema';
import {
  payment,
  userFiles,
  accountCheckout,
  accountDeletion,
  userMutationLock,
} from '@/db/app.schema';

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

async function withUserLock<T>(userId: string, operation: () => Promise<T>) {
  const db = getDb();
  const token = crypto.randomUUID();
  const acquired = await db
    .insert(userMutationLock)
    .values({ userId, token, createdAt: new Date() })
    .onConflictDoNothing()
    .returning({ token: userMutationLock.token });
  if (!acquired.length) {
    throw new APIError('CONFLICT', {
      code: 'ACCOUNT_OPERATION_IN_PROGRESS',
      message: 'Another account operation is in progress. Please try again.',
    });
  }
  try {
    return await operation();
  } finally {
    await db
      .delete(userMutationLock)
      .where(
        and(
          eq(userMutationLock.userId, userId),
          eq(userMutationLock.token, token)
        )
      );
  }
}

async function isAccountDeleting(userId: string): Promise<boolean> {
  const [record] = await getDb()
    .select({ userId: accountDeletion.userId })
    .from(accountDeletion)
    .where(eq(accountDeletion.userId, userId))
    .limit(1);
  return Boolean(record);
}

/** Wrap the entire upload/checkout operation, including external calls. */
export async function withUserMutation<T>(
  userId: string,
  operation: () => Promise<T>
): Promise<T> {
  return withUserLock(userId, async () => {
    const [record] = await getDb()
      .select({ id: user.id, banned: user.banned, banExpires: user.banExpires })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);
    if (
      !record ||
      (record.banned &&
        (!record.banExpires || record.banExpires.getTime() > Date.now())) ||
      (await isAccountDeleting(userId))
    ) {
      throw new APIError('FORBIDDEN', {
        code: 'ACCOUNT_UNAVAILABLE',
        message: 'This account is unavailable for new operations.',
      });
    }
    return operation();
  });
}

export function blocksAccountDeletion(
  record: Pick<
    typeof payment.$inferSelect,
    'type' | 'status' | 'periodEnd' | 'trialEnd'
  > & { cancelAtPeriodEnd?: boolean | null },
  now = Date.now()
): boolean {
  if (record.type !== 'subscription') return false;
  // Unknown/non-terminal states fail closed, including debt and pending checkout.
  if (!['canceled', 'incomplete_expired', 'failed'].includes(record.status)) {
    return true;
  }
  if (record.cancelAtPeriodEnd && !record.periodEnd) return true;
  return [record.periodEnd, record.trialEnd].some(
    (end) => end !== null && end.getTime() > now
  );
}

/**
 * Called before credentials or the user can be deleted. A failed cleanup leaves
 * the account, metadata and durable manifest intact; another deletion retries it.
 */
export async function prepareAccountDeletion(userId: string): Promise<void> {
  await withUserLock(userId, async () => {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(accountDeletion)
      .where(eq(accountDeletion.userId, userId))
      .limit(1);
    // The marker blocks new writes between preparation and Better Auth's delete.
    if (existing?.status === 'ready' || existing?.status === 'completed')
      return;

    const payments = await db
      .select()
      .from(payment)
      .where(eq(payment.userId, userId));
    const checkouts = await db
      .select()
      .from(accountCheckout)
      .where(eq(accountCheckout.userId, userId));
    // Expiry or a provider timeout cannot rule out payment. Only this user's
    // durable paid webhook record resolves an intent automatically.
    if (
      checkouts.some(
        (checkout) =>
          !checkout.resolvedAt &&
          !payments.some(
            (record) =>
              record.paid &&
              record.sessionId !== null &&
              (record.sessionId === checkout.id ||
                record.sessionId === checkout.providerSessionId)
          )
      )
    ) {
      throw new APIError('CONFLICT', {
        code: 'ACCOUNT_HAS_PENDING_CHECKOUT',
        message:
          'An outstanding checkout must be resolved before deletion. Visit Billing or contact support.',
      });
    }

    if (payments.some((record) => blocksAccountDeletion(record))) {
      throw new APIError('CONFLICT', {
        code: 'ACCOUNT_HAS_OPEN_SUBSCRIPTION',
        message:
          'Manage your subscription in Billing first. Resolve outstanding payments and wait until the subscription has ended before deleting your account.',
      });
    }

    const files = await db
      .select({ key: userFiles.r2Key })
      .from(userFiles)
      .where(eq(userFiles.userId, userId));
    const now = new Date();
    // Never infer ownership from user.image: users can set it to someone else's
    // same-origin asset. Only database-owned object keys can be deleted safely.
    // A pending manifest contains only unfinished work. The marker prevents new
    // uploads, so do not re-add already cleaned keys from surviving metadata.
    const fileKeys = existing
      ? existing.fileKeys
      : [...new Set(files.map((file) => file.key))];
    await db
      .insert(accountDeletion)
      .values({
        userId,
        status: 'pending',
        fileKeys,
        billingRecords: payments.map((record) => ({
          id: record.id,
          customerId: record.customerId,
          subscriptionId: record.subscriptionId,
          invoiceId: record.invoiceId,
          status: record.status,
          paid: record.paid,
        })),
        updatedAt: now,
        retainUntil: new Date(now.getTime() + RETENTION_MS),
      })
      .onConflictDoUpdate({
        target: accountDeletion.userId,
        set: { fileKeys, updatedAt: now },
      });

    try {
      if (fileKeys.length) {
        const { deleteFile } = await import('@/storage');
        for (const [index, key] of fileKeys.entries()) {
          await deleteFile(key);
          // Checkpoint progress so a provider/Worker limit does not make every
          // retry repeat the same prefix forever. R2 delete is idempotent.
          await db
            .update(accountDeletion)
            .set({ fileKeys: fileKeys.slice(index + 1), updatedAt: new Date() })
            .where(eq(accountDeletion.userId, userId));
        }
      }
    } catch {
      throw new APIError('SERVICE_UNAVAILABLE', {
        code: 'ACCOUNT_CLEANUP_PENDING',
        message:
          'File cleanup could not finish. Your account has not been deleted. Retry account deletion or contact support.',
      });
    }
    await db
      .update(accountDeletion)
      .set({ status: 'ready', updatedAt: new Date() })
      .where(eq(accountDeletion.userId, userId));
  });
}

export const accountDeletionHooks = {
  user: {
    delete: {
      before: async (record: { id: string }) => {
        await prepareAccountDeletion(record.id);
        // API keys use a polymorphic referenceId without a user foreign key.
        // The installed plugin does not revoke them when its owner is deleted.
        await getDb().delete(apikey).where(eq(apikey.referenceId, record.id));
      },
      after: async (record: { id: string }) =>
        completeAccountDeletion(record.id),
    },
  },
  // Better Auth removes accounts before user.delete.before. Keep credentials
  // intact when an admin deletion fails during subscription checks or cleanup.
  account: {
    delete: {
      before: async (
        record: { userId: string },
        context: { path?: string } | null
      ) => {
        if (
          context?.path === '/delete-user' ||
          context?.path === '/delete-user/callback' ||
          context?.path === '/admin/remove-user'
        ) {
          await prepareAccountDeletion(record.userId);
        }
      },
    },
  },
};

async function completeAccountDeletion(userId: string): Promise<void> {
  await getDb()
    .update(accountDeletion)
    .set({
      status: 'completed',
      updatedAt: new Date(),
      retainUntil: new Date(Date.now() + RETENTION_MS),
    })
    .where(eq(accountDeletion.userId, userId));
}
