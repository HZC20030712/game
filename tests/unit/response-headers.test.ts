import { describe, expect, it } from 'vitest';
import { withResponseSecurityHeaders } from '@/lib/response-headers';

function expectDefaultHeaders(response: Response) {
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(response.headers.get('referrer-policy')).toBe(
    'strict-origin-when-cross-origin'
  );
  expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  expect(response.headers.get('content-security-policy')).toBe(
    "frame-ancestors 'self'"
  );
}

describe('response security header defaults', () => {
  it('preserves an error response, its body, and authentication cookies', async () => {
    const headers = new Headers({ 'content-type': 'application/json' });
    headers.append('set-cookie', 'session=one; HttpOnly; Path=/');
    headers.append('set-cookie', 'locale=en; Path=/');
    const response = withResponseSecurityHeaders(
      new Response('{"error":"denied"}', { status: 403, headers })
    );

    expectDefaultHeaders(response);
    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(response.headers.getSetCookie()).toEqual([
      'session=one; HttpOnly; Path=/',
      'locale=en; Path=/',
    ]);
    expect(await response.json()).toEqual({ error: 'denied' });
  });

  it('adds defaults to an immutable redirect response', () => {
    const response = withResponseSecurityHeaders(
      Response.redirect('https://example.test/login', 308)
    );

    expectDefaultHeaders(response);
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe('https://example.test/login');
  });

  it('preserves extension preflight headers and its empty body', () => {
    const response = withResponseSecurityHeaders(
      new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': 'chrome-extension://test',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Expose-Headers': 'set-auth-token',
          Vary: 'Origin',
        },
      })
    );

    expectDefaultHeaders(response);
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    expect(response.headers.get('access-control-allow-origin')).toBe(
      'chrome-extension://test'
    );
    expect(response.headers.get('access-control-allow-headers')).toBe(
      'Content-Type, Authorization'
    );
    expect(response.headers.get('access-control-expose-headers')).toBe(
      'set-auth-token'
    );
    expect(response.headers.get('vary')).toBe('Origin');
  });

  it('keeps policies explicitly supplied by the route', () => {
    const headers = {
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    };
    const response = withResponseSecurityHeaders(
      new Response('ok', { headers })
    );

    for (const [name, value] of Object.entries(headers)) {
      expect(response.headers.get(name)).toBe(value);
    }
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('applies overrides such as CORS in the same copy and lets them win', async () => {
    const response = withResponseSecurityHeaders(
      new Response('ok', {
        status: 201,
        headers: { Vary: 'Accept', 'X-Frame-Options': 'DENY' },
      }),
      { Vary: 'Origin', 'Access-Control-Allow-Origin': 'chrome-extension://x' }
    );

    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.status).toBe(201);
    expect(response.headers.get('vary')).toBe('Origin');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('access-control-allow-origin')).toBe(
      'chrome-extension://x'
    );
    expect(await response.text()).toBe('ok');
  });
});
