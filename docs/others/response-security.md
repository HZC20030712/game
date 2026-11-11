# Response security defaults

The Worker entry point applies these defaults to application responses, including
redirects, API results, upload-limit responses, and extension CORS preflights:

| Header | Default |
| --- | --- |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Frame-Options` | `SAMEORIGIN` |
| `Content-Security-Policy` | `frame-ancestors 'self'` |

The framing policy allows same-origin embedding and prevents other origins from
framing the application. A route that intentionally supports another embedding
policy must supply its own CSP and compatible `X-Frame-Options` policy.

`src/lib/response-headers.ts` preserves headers already supplied by a route,
including stricter security policies, authentication cookies, content types,
redirect locations, and CORS headers. It preserves the response body and status.

This CSP only controls framing. It does not restrict script, image, connection,
or style sources, so existing SSR hydration, OAuth redirects, analytics, and
Crisp integrations retain their behavior. A broader CSP needs a separate inventory
of the deployment's scripts and services.

Static assets served directly by Cloudflare's asset handler can bypass the Worker.
Configure their headers at the asset or edge layer if required. These application
defaults do not change Cloudflare dashboard rules or deploy the Worker.

Crisp and analytics only initialize in production. A configured Crisp website ID
does not load the SDK during local development or dev-mode E2E runs. In production,
Crisp retains its existing deferred initialization after browser idle time.
