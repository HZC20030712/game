import type { QueryClient, QueryKey } from '@tanstack/react-query';

export const AUTH_CHANGE_EVENT = 'app:auth-change';

export function privateQueryKey(
  userId: string | undefined,
  ...parts: unknown[]
) {
  return ['private', userId ?? null, ...parts] as const;
}

export function keepPreviousUserData<T>(
  userId: string | undefined,
  data: T | undefined,
  previousQuery: { queryKey: QueryKey } | undefined
): T | undefined {
  return userId && previousQuery?.queryKey[1] === userId ? data : undefined;
}

/** Cancellation happens before removal so late responses cannot restore data. */
export function clearPrivateCache(client: QueryClient, keepUserId?: string) {
  const isOldPrivateKey = (key: QueryKey | undefined) =>
    key?.[0] === 'private' && (!keepUserId || key[1] !== keepUserId);
  void client.cancelQueries({ predicate: (q) => isOldPrivateKey(q.queryKey) });
  client.removeQueries({ predicate: (q) => isOldPrivateKey(q.queryKey) });
  const mutations = client.getMutationCache();
  for (const mutation of mutations.getAll()) {
    if (isOldPrivateKey(mutation.options.mutationKey))
      mutations.remove(mutation);
  }
}

/** Send an invalidation signal only; never put session data in localStorage. */
export function broadcastAuthChange() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
  try {
    window.localStorage.setItem(AUTH_CHANGE_EVENT, crypto.randomUUID());
  } catch {
    // Other tabs still revalidate through Better Auth's focus/online handlers.
  }
}
