import { fetchList } from '@/lib/list-query-error';
import {
  usePrivateSession,
  usePrivateMutationUserId,
} from '@/hooks/use-private-user';
import {
  privateQueryKey,
  keepPreviousUserData,
} from '@/auth/private-query-cache';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteUserFile,
  listUserFiles,
  uploadUserFile,
} from '@/api/user-files';
import { DEFAULT_AVATARS_FOLDER } from '@/storage/constants';

export const userFilesKeys = {
  all: (userId: string | undefined) => privateQueryKey(userId, 'user-files'),
  list: (
    userId: string | undefined,
    params: { pageIndex: number; pageSize: number }
  ) => [...userFilesKeys.all(userId), 'list', params] as const,
};

/**
 * Fetches a list of user files
 */
export function useUserFiles(pageIndex: number, pageSize: number) {
  const { userId, isReady } = usePrivateSession();
  return useQuery({
    queryKey: userFilesKeys.list(userId, { pageIndex, pageSize }),
    queryFn: ({ signal }) =>
      listUserFiles({
        data: { pageIndex, pageSize },
        signal,
        fetch: fetchList,
      }),
    enabled: isReady,
    placeholderData: (data, query) => keepPreviousUserData(userId, data, query),
  });
}

/**
 * Deletes a user file
 */
export function useDeleteUserFile() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();
  return useMutation({
    mutationKey: userFilesKeys.all(userId),
    mutationFn: (id: string) => deleteUserFile({ data: { id } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userFilesKeys.all(userId) });
    },
  });
}

/**
 * Uploads a user file
 */
export function useUploadUserFile() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();
  return useMutation({
    mutationKey: userFilesKeys.all(userId),
    mutationFn: async (params: {
      file: File;
      isPublic?: boolean;
      description?: string;
    }) => {
      const form = new FormData();
      form.append('file', params.file);
      if (params.isPublic !== undefined) {
        form.append('isPublic', params.isPublic ? 'true' : 'false');
      }
      if (params.description != null && params.description !== '') {
        form.append('description', params.description);
      }
      return uploadUserFile({ data: form });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userFilesKeys.all(userId) });
    },
  });
}

/**
 * Uploads a file to the avatars folder
 */
export function useUploadUserAvatar() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();
  return useMutation({
    mutationKey: userFilesKeys.all(userId),
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      form.append('isPublic', 'true');
      form.append('folder', DEFAULT_AVATARS_FOLDER);
      return uploadUserFile({ data: form });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userFilesKeys.all(userId) });
    },
  });
}
