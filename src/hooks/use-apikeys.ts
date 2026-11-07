import { ListQueryError } from '@/lib/list-query-error';
import {
  usePrivateSession,
  usePrivateMutationUserId,
} from '@/hooks/use-private-user';
import {
  privateQueryKey,
  keepPreviousUserData,
} from '@/auth/private-query-cache';
import { authClient } from '@/auth/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export const apiKeysKeys = {
  all: (userId: string | undefined) => privateQueryKey(userId, 'apikeys'),
  list: (
    userId: string | undefined,
    params: { pageIndex: number; pageSize: number }
  ) => [...apiKeysKeys.all(userId), 'list', params] as const,
};

export function useApiKeys(pageIndex: number, pageSize: number) {
  const { userId, isReady } = usePrivateSession();
  return useQuery({
    queryKey: apiKeysKeys.list(userId, { pageIndex, pageSize }),
    queryFn: async ({ signal }) => {
      const result = await authClient.apiKey.list({
        fetchOptions: { signal },
        query: {
          limit: pageSize,
          offset: pageIndex * pageSize,
          sortBy: 'createdAt',
          sortDirection: 'desc',
        },
      });

      if (result.error) {
        throw new ListQueryError(result.error.status);
      }

      const items = result.data?.apiKeys ?? [];
      return { items, total: result.data?.total ?? 0 };
    },
    enabled: isReady,
    placeholderData: (data, query) => keepPreviousUserData(userId, data, query),
  });
}

export function useCreateApiKey() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();

  return useMutation({
    mutationKey: apiKeysKeys.all(userId),
    mutationFn: async ({ name }: { name: string }) => {
      const { data, error } = await authClient.apiKey.create({ name });

      if (error) {
        throw new Error(error.message || 'Failed to create API key');
      }

      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: apiKeysKeys.all(userId) });
    },
  });
}

export function useDeleteApiKey() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();

  return useMutation({
    mutationKey: apiKeysKeys.all(userId),
    mutationFn: async ({ keyId }: { keyId: string }) => {
      const { error } = await authClient.apiKey.delete({ keyId });

      if (error) {
        throw new Error(error.message || 'Failed to delete API key');
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: apiKeysKeys.all(userId) });
    },
  });
}
