import { authClient } from '@/auth/client';

/** Keep cache identity stable while pausing queries during revalidation. */
export function usePrivateSession() {
  const { data, isPending, isRefetching, error } = authClient.useSession();
  const userId = !isPending && !error ? data?.user.id : undefined;
  return { userId, isReady: !!userId && !isRefetching };
}

/** Keep pending mutations attached during same-user session revalidation. */
export function usePrivateMutationUserId() {
  return usePrivateSession().userId;
}
