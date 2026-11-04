import { useEffect } from 'react';
import { authClient } from '@/auth/client';
import {
  AUTH_CHANGE_EVENT,
  clearPrivateCache,
} from '@/auth/private-query-cache';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

export function getContext() {
  const queryClient = new QueryClient();
  return {
    queryClient,
  };
}

export function Provider({
  children,
  queryClient,
}: {
  children: React.ReactNode;
  queryClient: QueryClient;
}) {
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  useEffect(() => {
    const onLocalChange = () => {
      clearPrivateCache(queryClient);
      void session.refetch();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_CHANGE_EVENT) return;
      clearPrivateCache(queryClient);
      void session.refetch();
    };
    window.addEventListener(AUTH_CHANGE_EVENT, onLocalChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, onLocalChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [queryClient, session.refetch]);

  useEffect(() => {
    if (session.isPending || session.isRefetching) {
      void queryClient.cancelQueries({ queryKey: ['private'] });
      return;
    }
    clearPrivateCache(queryClient, session.error ? undefined : userId);
  }, [
    queryClient,
    userId,
    session.isPending,
    session.isRefetching,
    session.error,
  ]);

  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}
