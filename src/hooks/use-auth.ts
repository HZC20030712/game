import { privateQueryKey } from '@/auth/private-query-cache';
import { usePrivateSession } from '@/hooks/use-private-user';
import { authClient } from '@/auth/client';
import { useQuery } from '@tanstack/react-query';

export const userAccountsKeys = {
  list: (userId: string | undefined) => privateQueryKey(userId, 'userAccounts'),
};

export function useUserAccounts(requestedUserId: string | undefined) {
  const { userId: currentUserId, isReady } = usePrivateSession();
  const userId = currentUserId === requestedUserId ? currentUserId : undefined;
  return useQuery({
    queryKey: userAccountsKeys.list(userId ?? ''),
    queryFn: async ({ signal }) => {
      if (!userId) throw new Error('User ID is required');
      const accounts = await authClient.listAccounts({
        fetchOptions: { signal },
      });
      if ('data' in accounts && Array.isArray(accounts.data))
        return accounts.data;
      throw new Error('Failed to fetch user accounts');
    },
    enabled: isReady && !!userId,
  });
}

export function useHasCredentialProvider(userId: string | undefined) {
  const { data: accounts, isLoading, error, refetch } = useUserAccounts(userId);
  const hasCredentialProvider =
    accounts?.some((account) => account.providerId === 'credential') ?? false;
  return { hasCredentialProvider, isLoading, error, refetch };
}
