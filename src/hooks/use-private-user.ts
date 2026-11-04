import { authClient } from '@/auth/client';

/** Do not send private requests using an identity still being revalidated. */
export function usePrivateUserId() {
  const { data, isPending, isRefetching, error } = authClient.useSession();
  return !isPending && !isRefetching && !error ? data?.user.id : undefined;
}
