import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import {
  clearPrivateCache,
  keepPreviousUserData,
  privateQueryKey,
} from '@/auth/private-query-cache';

describe('private query cache isolation', () => {
  it('keeps user caches distinct and preserves public and current-user data', () => {
    const client = new QueryClient();
    const a = privateQueryKey('a', 'files', { page: 0 });
    const b = privateQueryKey('b', 'files', { page: 0 });
    client.setQueryData(a, ['a.txt']);
    client.setQueryData(b, ['b.txt']);
    client.setQueryData(['public'], ['news']);
    clearPrivateCache(client, 'b');
    expect(client.getQueryData(a)).toBeUndefined();
    expect(client.getQueryData(b)).toEqual(['b.txt']);
    expect(client.getQueryData(['public'])).toEqual(['news']);
    client.clear();
  });

  it('aborts in-flight requests and ignores their delayed results after signout', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const key = privateQueryKey('a', 'apikeys');
    const aborted = vi.fn();
    let finish!: (data: string[]) => void;
    const pending = client
      .fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => {
          signal.addEventListener('abort', aborted);
          // Even a transport that ignores AbortSignal must not restore this cache.
          return new Promise<string[]>((resolve) => {
            finish = resolve;
          });
        },
      })
      .catch(() => undefined);
    clearPrivateCache(client);
    expect(aborted).toHaveBeenCalledOnce();
    finish(['old-private-key']);
    await pending;
    await Promise.resolve();
    expect(client.getQueryCache().find({ queryKey: key })).toBeUndefined();
    client.clear();
  });

  it('does not cancel the newly authenticated user request', async () => {
    const client = new QueryClient();
    const key = privateQueryKey('b', 'files');
    const abort = vi.fn();
    const pending = client.fetchQuery({
      queryKey: key,
      queryFn: async ({ signal }) => {
        signal.addEventListener('abort', abort);
        return ['b.txt'];
      },
    });
    clearPrivateCache(client, 'b');
    expect(await pending).toEqual(['b.txt']);
    expect(abort).not.toHaveBeenCalled();
    client.clear();
  });

  it('retains pagination placeholders only for the same confirmed user', () => {
    const data = ['a.txt'];
    const query = { queryKey: privateQueryKey('a', 'files', { page: 0 }) };
    expect(keepPreviousUserData('a', data, query)).toBe(data);
    expect(keepPreviousUserData('b', data, query)).toBeUndefined();
    expect(keepPreviousUserData(undefined, data, query)).toBeUndefined();
  });

  it('removes private mutation results without removing public mutations', () => {
    const client = new QueryClient();
    const cache = client.getMutationCache();
    const secret = cache.build(client, {
      mutationKey: privateQueryKey('a', 'apikeys'),
    });
    const other = cache.build(client, {
      mutationKey: privateQueryKey('b', 'apikeys'),
    });
    const publicMutation = cache.build(client, { mutationKey: ['contact'] });
    clearPrivateCache(client, 'b');
    expect(cache.getAll()).not.toContain(secret);
    expect(cache.getAll()).toEqual([other, publicMutation]);
    client.clear();
  });
});
