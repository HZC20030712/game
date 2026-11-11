import { fetchList } from '@/lib/list-query-error';
import { privateQueryKey } from '@/auth/private-query-cache';
import {
  usePrivateSession,
  usePrivateMutationUserId,
} from '@/hooks/use-private-user';
import { authClient } from '@/auth/client';
import { listUsers } from '@/api/users';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnSort } from '@tanstack/react-table';

type UsersSortingState = ColumnSort[];

interface SimpleFilter {
  id: string;
  value: string;
}

export const usersKeys = {
  all: (userId: string | undefined) => privateQueryKey(userId, 'users'),
  list: (
    userId: string | undefined,
    params: {
      pageIndex: number;
      pageSize: number;
      search: string;
      sorting: UsersSortingState;
      filters: SimpleFilter[];
    }
  ) => [...usersKeys.all(userId), 'list', params] as const,
};

/**
 * Fetch users with pagination, search, sort, filters
 */
export function useUsers(
  pageIndex: number,
  pageSize: number,
  search: string,
  sorting: UsersSortingState,
  filters: SimpleFilter[]
) {
  const { userId, isReady } = usePrivateSession();
  return useQuery({
    enabled: isReady,
    queryKey: usersKeys.list(userId, {
      pageIndex,
      pageSize,
      search,
      sorting,
      filters,
    }),
    queryFn: async ({ signal }) => {
      const first = sorting[0];
      const sortId = first?.id ?? 'createdAt';
      const sortDesc = first?.desc ?? true;
      const roleFilter = filters.find((f) => f.id === 'role');
      const statusFilter = filters.find((f) => f.id === 'status');
      const status =
        statusFilter?.value === 'active' || statusFilter?.value === 'inactive'
          ? statusFilter.value
          : undefined;
      return listUsers({
        signal,
        fetch: fetchList,
        data: {
          pageIndex,
          pageSize,
          search,
          sortId,
          sortDesc,
          role: roleFilter?.value,
          status,
        },
      });
    },
  });
}

/**
 * Ban user via Better Auth admin plugin
 */
export function useBanUser() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();
  return useMutation({
    mutationKey: usersKeys.all(userId),
    mutationFn: async (opts: {
      userId: string;
      banReason: string;
      banExpiresIn?: number;
    }) => {
      const { data, error } = await authClient.admin.banUser({
        userId: opts.userId,
        banReason: opts.banReason,
        banExpiresIn: opts.banExpiresIn,
      });
      if (error) throw new Error(error.message || 'Failed to ban user');
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: usersKeys.all(userId) });
    },
  });
}

/**
 * Unban user via Better Auth admin plugin
 */
export function useUnbanUser() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();
  return useMutation({
    mutationKey: usersKeys.all(userId),
    mutationFn: async (opts: { userId: string }) => {
      const { data, error } = await authClient.admin.unbanUser({
        userId: opts.userId,
      });
      if (error) throw new Error(error.message || 'Failed to unban user');
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: usersKeys.all(userId) });
    },
  });
}
