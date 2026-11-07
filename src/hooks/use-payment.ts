import { getCurrentPlan } from '@/api/payment';
import { privateQueryKey } from '@/auth/private-query-cache';
import { usePrivateSession } from '@/hooks/use-private-user';
import { useQuery } from '@tanstack/react-query';

export const paymentKeys = {
  currentPlan: (userId: string | undefined) =>
    privateQueryKey(userId, 'currentPlan'),
};

export function useCurrentPlan(enabled = true) {
  const { userId, isReady } = usePrivateSession();
  return useQuery({
    queryKey: paymentKeys.currentPlan(userId),
    queryFn: ({ signal }) => getCurrentPlan({ signal }),
    enabled: enabled && isReady,
    refetchOnWindowFocus: true,
  });
}
