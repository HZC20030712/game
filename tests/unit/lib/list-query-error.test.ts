import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchList,
  getListErrorKind,
  ListQueryError,
} from '@/lib/list-query-error';

afterEach(() => vi.unstubAllGlobals());

describe('list request failures', () => {
  it.each([
    401, 403, 500,
  ])('rejects HTTP %s before raw response decoding can report success', async (status) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: 'Request failed' }, { status })
        )
    );

    await expect(fetchList('https://example.test/list')).rejects.toMatchObject({
      status,
    });
  });

  it('preserves successful responses and abort signals for the decoder', async () => {
    const response = Response.json({ items: [], total: 0 });
    const request = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', request);
    const controller = new AbortController();

    expect(
      await fetchList('https://example.test/list', {
        signal: controller.signal,
      })
    ).toBe(response);
    expect(request).toHaveBeenCalledWith('https://example.test/list', {
      signal: controller.signal,
    });
    expect(response.bodyUsed).toBe(false);
  });

  it('preserves network failures', async () => {
    const error = new TypeError('Failed to fetch');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(error));
    await expect(fetchList('https://example.test/list')).rejects.toBe(error);
  });

  it.each([
    [new ListQueryError(401), 'unauthorized'],
    [new ListQueryError(403), 'forbidden'],
    [new ListQueryError(500), 'load'],
    [new TypeError('Failed to fetch'), 'load'],
    [null, 'load'],
  ])('classifies %s as %s', (error, expected) => {
    expect(getListErrorKind(error)).toBe(expected);
  });
});
