import { describe, expect, it, vi } from 'vitest';
import { withRequestBodyLimit } from '@/lib/request-body';

function streamedRequest(chunks: number[], length?: string) {
  let index = 0;
  const cancel = vi.fn();
  const pull = vi.fn(
    (controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (index === chunks.length) controller.close();
      else controller.enqueue(new Uint8Array(chunks[index++]));
    }
  );
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST',
    headers: length === undefined ? {} : { 'content-length': length },
    body: new ReadableStream({ pull, cancel }, { highWaterMark: 0 }),
    duplex: 'half',
  };
  return {
    request: new Request('https://example.test/upload', init),
    pull,
    cancel,
  };
}
const consume = async (request: Request) =>
  new Response(String((await request.arrayBuffer()).byteLength));

describe('request body byte limit', () => {
  it('rejects a declared oversized body without reading or invoking the parser', async () => {
    const { request, pull, cancel } = streamedRequest([1], '11');
    const handler = vi.fn(consume);
    expect((await withRequestBodyLimit(request, 10, handler)).status).toBe(413);
    expect(handler).not.toHaveBeenCalled();
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([
    undefined,
    '1',
    'invalid',
  ])('counts actual bytes with Content-Length=%s', async (length) => {
    const { request, pull, cancel } = streamedRequest([6, 5, 100], length);
    const result = await withRequestBodyLimit(request, 10, consume);
    expect(result.status).toBe(413);
    expect(pull).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('accepts the exact limit and preserves request metadata', async () => {
    const { request } = streamedRequest([6, 4]);
    request.headers.set('authorization', 'Bearer test');
    const result = await withRequestBodyLimit(request, 10, async (bounded) => {
      expect(bounded.url).toBe(request.url);
      expect(bounded.method).toBe('POST');
      expect(bounded.headers.get('authorization')).toBe('Bearer test');
      return consume(bounded);
    });
    expect(result.status).toBe(200);
    expect(await result.text()).toBe('10');
  });

  it('returns 413 when the framework catches the stream error', async () => {
    const { request } = streamedRequest([11]);
    const result = await withRequestBodyLimit(request, 10, async (bounded) => {
      try {
        await bounded.arrayBuffer();
        return new Response();
      } catch {
        return new Response('parser error', { status: 500 });
      }
    });
    expect(result.status).toBe(413);
  });

  it('streams valid multipart data through the real formData parser', async () => {
    const form = new FormData();
    form.set(
      'file',
      new File(['small upload'], 'test.txt', { type: 'text/plain' })
    );
    const request = new Request('https://example.test/upload', {
      method: 'POST',
      body: form,
    });
    const result = await withRequestBodyLimit(
      request,
      1024,
      async (bounded) => {
        const parsed = await bounded.formData();
        const file = parsed.get('file') as File;
        expect(file.name).toBe('test.txt');
        expect(await file.text()).toBe('small upload');
        return new Response('ok');
      }
    );
    expect(result.status).toBe(200);
  });

  it('does not consume the stream when a handler rejects before parsing', async () => {
    const { request, pull, cancel } = streamedRequest([10]);
    const result = await withRequestBodyLimit(
      request,
      10,
      async () => new Response(null, { status: 401 })
    );
    expect(result.status).toBe(401);
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('preserves unrelated parser or handler errors', async () => {
    const { request, cancel } = streamedRequest([1]);
    await expect(
      withRequestBodyLimit(request, 10, async () => {
        throw new Error('unrelated');
      })
    ).rejects.toThrow('unrelated');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('passes requests without bodies through unchanged', async () => {
    const request = new Request('https://example.test');
    const handler = vi.fn(async () => new Response('ok'));
    await withRequestBodyLimit(request, 10, handler);
    expect(handler).toHaveBeenCalledWith(request);
  });
});
