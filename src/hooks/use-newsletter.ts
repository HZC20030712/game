import { privateQueryKey } from '@/auth/private-query-cache';
import {
  usePrivateSession,
  usePrivateMutationUserId,
} from '@/hooks/use-private-user';
import {
  getNewsletterStatus,
  subscribeNewsletter,
  unsubscribeNewsletter,
} from '@/api/newsletter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export const newsletterKeys = {
  status: (userId: string | undefined, email: string) =>
    privateQueryKey(userId, 'newsletter', email),
};

export function useNewsletterStatus(email: string | undefined) {
  const { userId, isReady } = usePrivateSession();
  return useQuery({
    queryKey: newsletterKeys.status(userId, email ?? ''),
    queryFn: ({ signal }) => getNewsletterStatus({ signal }),
    enabled: isReady && !!email,
    staleTime: 5 * 60 * 1000,
  });
}

export function useSubscribeNewsletter() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();
  return useMutation({
    mutationKey: privateQueryKey(userId, 'newsletter'),
    mutationFn: (email: string) => subscribeNewsletter({ data: { email } }),
    onSuccess: (_, email) => {
      queryClient.invalidateQueries({
        queryKey: newsletterKeys.status(userId, email),
      });
    },
  });
}

export function useUnsubscribeNewsletter() {
  const queryClient = useQueryClient();
  const userId = usePrivateMutationUserId();
  return useMutation({
    mutationKey: privateQueryKey(userId, 'newsletter'),
    mutationFn: (_email: string) => unsubscribeNewsletter(),
    onSuccess: (_, email) => {
      queryClient.invalidateQueries({
        queryKey: newsletterKeys.status(userId, email),
      });
    },
  });
}
