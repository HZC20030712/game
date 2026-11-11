import { env } from 'cloudflare:workers';
import { createFileRoute } from '@tanstack/react-router';
import { KvCacheProvider } from '@/cache/provider/kv';
import { websiteConfig } from '@/config/website';
import { DEFAULT_USER_FILES_FOLDER } from '@/storage/constants';
import { R2Provider } from '@/storage/provider/r2';
import { sanitizeFolder } from '@/storage/utils';

const TEST_API_SECRET = 'local-e2e-secret';

function assertE2EAccess(request: Request) {
  const requestSecret = request.headers.get('x-e2e-secret');
  const isLocalE2EMode =
    import.meta.env.DEV === true && import.meta.env.MODE === 'e2e';

  if (!isLocalE2EMode || requestSecret !== TEST_API_SECRET) {
    return Response.json({ error: 'Not Found' }, { status: 404 });
  }

  return null;
}

export const Route = createFileRoute('/api/e2e/services')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const accessError = assertE2EAccess(request);
        if (accessError) return accessError;

        // A fixed scenario only: callers cannot select keys, values, bindings,
        // or operations. Each invocation owns a unique disposable namespace.
        const namespace = `e2e-service-${crypto.randomUUID()}`;
        const kvPrefix = `${namespace}/group/`;
        const kvKeys = [`${kvPrefix}a`, `${kvPrefix}b`, `${namespace}/keep`];
        const folder =
          sanitizeFolder(websiteConfig.storage?.userFilesFolder) ??
          DEFAULT_USER_FILES_FOLDER;
        const r2Keys = Array.from(
          { length: 5 },
          (_, index) => `${folder}/${namespace}/${index}.txt`
        );
        const cache = new KvCacheProvider();
        const storage = new R2Provider();
        let result: Record<string, unknown>;
        try {
          const value = { nested: { enabled: false }, items: [0, '你好'] };
          await cache.setJson(kvKeys[0]!, value, 60);
          await cache.setJson(kvKeys[1]!, { second: true }, 60);
          await cache.setJson(kvKeys[2]!, { retained: true }, 60);
          const cached = await cache.getJson(kvKeys[0]!);
          await cache.deleteByPrefix(kvPrefix);
          const invalidated = await Promise.all(
            kvKeys.slice(0, 2).map((key) => cache.getJson(key))
          );
          const retained = await cache.getJson(kvKeys[2]!);

          for (const [index, key] of r2Keys.entries()) {
            await env.BUCKET.put(key, `service object ${index}`, {
              httpMetadata: { contentType: 'text/plain' },
            });
          }
          const listed: string[] = [];
          const pageSizes: number[] = [];
          let cursor: string | undefined;
          let hasMore = false;
          // Bound the probe even if a provider upgrade repeats a cursor.
          for (let page = 0; page < 10; page++) {
            const listing = await storage.listUserFiles(namespace, {
              limit: 2,
              cursor,
            });
            listed.push(...listing.objects.map((object) => object.key));
            pageSizes.push(listing.objects.length);
            hasMore = listing.hasMore;
            cursor = listing.nextCursor;
            if (!hasMore) break;
          }
          const file = await storage.getFile(r2Keys[0]!);
          const contents = file ? await new Response(file.body).text() : null;
          const info = await storage.getFileInfo(r2Keys[0]!);
          await storage.deleteFile(r2Keys[0]!);
          const deleted = (await storage.getFile(r2Keys[0]!)) === null;
          result = {
            kv: { cached, invalidated, retained },
            r2: {
              expectedKeys: r2Keys,
              listedKeys: listed,
              pageSizes,
              hasMore,
              nextCursor: cursor ?? null,
              contents,
              contentType: file?.contentType,
              info,
              deleted,
            },
          };
        } finally {
          // Include every planned key, even when setup or assertions fail.
          await Promise.all([
            ...kvKeys.map((key) => env.CACHE.delete(key)),
            ...r2Keys.map((key) => env.BUCKET.delete(key)),
          ]);
        }
        const remaining = await Promise.all([
          ...kvKeys.map((key) => env.CACHE.get(key)),
          ...r2Keys.map((key) => env.BUCKET.head(key)),
        ]);
        return Response.json({
          ...result,
          cleanedUp: remaining.every((object) => object === null),
        });
      },
    },
  },
});
