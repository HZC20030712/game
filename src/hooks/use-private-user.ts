import { authClient } from '@/auth/client';

/** Do not send private requests using an identity still being revalidated. */
export function usePrivateUserId() {
  const { data, isPending, isRefetching, error } = authClient.useSession();
  return !isPending && !isRefetching && !error ? data?.user.id : undefined;
}

/** Keep pending mutations attached during same-user session revalidation. */
export function usePrivateMutationUserId() {
  const { data, isPending, error } = authClient.useSession();
  return !isPending && !error ? data?.user.id : undefined;
}
