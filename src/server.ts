import { env } from 'cloudflare:workers';
import { createRuntimeConfigReporter } from '@/env/runtime-config';
import { withResponseSecurityHeaders } from '@/lib/response-headers';
// DO NOT DELETE THIS FILE!!!
// This file is a good smoke test to make sure the custom server entry is working
import { logOperationalEvent } from '@/lib/observability';
import handler from '@tanstack/react-start/server-entry';
import { localeMiddleware } from '@/locale/middleware';
import { getUnavailableContentRedirect } from '@/lib/content-links';
import { serverEnv } from '@/env/server';
import { websiteConfig } from '@/config/website';
import {
  MULTIPART_OVERHEAD_BYTES,
  withRequestBodyLimit,
} from '@/lib/request-body';
import { DEFAULT_MAX_FILE_SIZE } from '@/storage/constants';
import {
  getTrustedExtensionOrigins,
  getTrustedOrigins,
  isTrustedExtensionOrigin,
} from '@/auth/trusted-origins';

/**
 * TanStack Start server entry
 * https://github.com/backpine/tanstack-start-on-cloudflare/blob/main/src/server.ts
 */
logOperationalEvent.info(
  "[server-entry]: using custom server entry in 'src/server.ts'"
);

/**
 * CORS support for the browser extension (mkext-template).
 * Extension requests arrive with `Origin: chrome-extension://<id>`. We only add
 * CORS headers for that origin so normal web/SSR traffic is completely unaffected.
 * Bearer-token auth is used (not cookies), so credentials are not required.
 */
const trustedExtensionOrigins = getTrustedExtensionOrigins(
  getTrustedOrigins(serverEnv.BETTER_AUTH_TRUSTED_ORIGINS)
);

function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Expose-Headers': 'set-auth-token',
    Vary: 'Origin',
  };
}

const reportRuntimeConfig = createRuntimeConfigReporter((issues) => {
  logOperationalEvent.warn('Runtime configuration issues:', issues);
});

export default {
  async fetch(request: Request) {
    // Local E2E intentionally substitutes mail and disables external services.
    if (!(import.meta.env.DEV && import.meta.env.MODE === 'e2e')) {
      reportRuntimeConfig(websiteConfig, process.env, env, {
        production: import.meta.env.PROD,
      });
    }
    const origin = request.headers.get('Origin');

    // Preflight from the extension: answer directly, don't hit the app handler.
    if (
      isTrustedExtensionOrigin(origin, trustedExtensionOrigins) &&
      request.method === 'OPTIONS'
    ) {
      return withResponseSecurityHeaders(
        new Response(null, { status: 204, headers: corsHeaders(origin) })
      );
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      const url = new URL(request.url);
      const target = getUnavailableContentRedirect(url.pathname);
      if (target) {
        url.pathname = target;
        return withResponseSecurityHeaders(Response.redirect(url, 308));
      }
    }

    const resolve = (boundedRequest: Request) =>
      localeMiddleware(boundedRequest, () =>
        handler.fetch(boundedRequest, {
          context: {
            fromFetch: true,
          },
        })
      );
    const multipart =
      request.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase() === 'multipart/form-data';
    const response = multipart
      ? await withRequestBodyLimit(
          request,
          (websiteConfig.storage?.maxFileSize ?? DEFAULT_MAX_FILE_SIZE) +
            MULTIPART_OVERHEAD_BYTES,
          resolve
        )
      : await resolve(request);

    // Add CORS headers to extension responses (clone so headers stay mutable).
    if (isTrustedExtensionOrigin(origin, trustedExtensionOrigins)) {
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(corsHeaders(origin))) {
        headers.set(key, value);
      }
      return withResponseSecurityHeaders(
        new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        })
      );
    }

    return withResponseSecurityHeaders(response);
  },
};
