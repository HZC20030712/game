import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { beforeEach, expect, test, vi } from 'vitest';
import { privateQueryKey } from '@/auth/private-query-cache';

const mocks = vi.hoisted(() => ({ useSession: vi.fn() }));
vi.mock('@/auth/client', () => ({
  authClient: { useSession: mocks.useSession },
}));
import {
  usePrivateMutationUserId,
  usePrivateSession,
} from '@/hooks/use-private-user';

const settled = {
  data: { user: { id: 'user_a' } },
  isPending: false,
  isRefetching: false,
  error: null,
};
beforeEach(() => mocks.useSession.mockReturnValue(settled));

test('same-user refresh retains cached credential-provider data and mutation identity', () => {
  const client = new QueryClient();
  const before = usePrivateSession();
  expect(before).toEqual({ userId: 'user_a', isReady: true });
  const key = privateQueryKey(before.userId, 'userAccounts');
  const accounts = [{ providerId: 'credential' }];
  client.setQueryData(key, accounts);
  const observer = new QueryObserver(client, {
    queryKey: key,
    enabled: before.isReady,
  });
  mocks.useSession.mockReturnValue({ ...settled, isRefetching: true });
  const refreshing = usePrivateSession();
  expect(refreshing).toEqual({ userId: 'user_a', isReady: false });
  expect(usePrivateMutationUserId()).toBe('user_a');
  observer.setOptions({
    queryKey: privateQueryKey(refreshing.userId, 'userAccounts'),
    enabled: refreshing.isReady,
  });
  expect(observer.getCurrentResult().data).toEqual(accounts);
  expect(observer.getCurrentResult().isLoading).toBe(false);
  observer.destroy();
  client.clear();
});

test.each([
  { ...settled, data: null },
  { ...settled, isPending: true },
  { ...settled, error: new Error('Session failed') },
])('unconfirmed or failed sessions cannot use the previous identity', (session) => {
  mocks.useSession.mockReturnValue(session);
  expect(usePrivateSession()).toEqual({ userId: undefined, isReady: false });
  expect(usePrivateMutationUserId()).toBeUndefined();
});

test('a confirmed account switch changes query and mutation ownership', () => {
  mocks.useSession.mockReturnValue({
    ...settled,
    data: { user: { id: 'user_b' } },
  });
  expect(usePrivateSession()).toEqual({ userId: 'user_b', isReady: true });
  expect(usePrivateMutationUserId()).toBe('user_b');
});
