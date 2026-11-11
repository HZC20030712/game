const DEFAULT_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "frame-ancestors 'self'",
};

/**
 * Add defaults without replacing policies set by a route. `overrides` (for
 * example CORS) always win and are applied in the same single copy.
 */
export function withResponseSecurityHeaders(
  response: Response,
  overrides?: Record<string, string>
): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(overrides ?? {})) {
    headers.set(name, value);
  }
  for (const [name, value] of Object.entries(DEFAULT_SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
