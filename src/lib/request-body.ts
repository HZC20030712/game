/** Allow multipart boundaries, fields and server-function context beyond the file. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

const tooLarge = () =>
  Response.json({ error: 'Request body too large' }, { status: 413 });

/**
 * Bound bytes delivered to a body parser without buffering a second full copy.
 * The handler must finish consuming the request before returning its response.
 */
export async function withRequestBodyLimit(
  request: Request,
  maxBytes: number,
  handle: (request: Request) => Promise<Response>
): Promise<Response> {
  if (!request.body) return handle(request);
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await request.body.cancel().catch(() => {});
    return tooLarge();
  }

  const reader = request.body.getReader();
  let bytes = 0;
  let exceeded = false;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { value, done } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          exceeded = true;
          controller.error(new Error('Request body too large'));
          await reader.cancel().catch(() => {});
          return;
        }
        controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 }
  );

  try {
    // duplex is needed for streamed Request bodies in Node-based tests; Workers
    // accept the same standard Web Stream body without buffering it first.
    const init: RequestInit & { duplex: 'half' } = { body, duplex: 'half' };
    const response = await handle(new Request(request, init));
    // Framework parsers can catch stream errors and turn them into a 500. Keep
    // the actual size violation a 413 even when that happens.
    return exceeded ? tooLarge() : response;
  } catch (error) {
    if (exceeded) return tooLarge();
    throw error;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
