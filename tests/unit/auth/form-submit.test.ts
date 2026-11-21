import { describe, expect, test, vi } from 'vitest';
import {
  createAuthFormHandlers,
  isSameOriginFormPost,
} from '@/auth/form-submit';

const ORIGIN = 'https://app.example.test';

function makeFormRequest(
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {}
) {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
      'content-type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    body: new URLSearchParams(fields).toString(),
  });
}

describe('isSameOriginFormPost', () => {
  test('accepts same-origin Origin with same-origin Fetch Metadata', () => {
    const request = makeFormRequest('/auth/login', {});
    expect(isSameOriginFormPost(request)).toBe(true);
  });

  test('accepts same-origin Referer when Origin is absent', () => {
    const request = new Request(`${ORIGIN}/auth/login`, {
      method: 'POST',
      headers: {
        referer: `${ORIGIN}/auth/login?callbackUrl=%2Fdashboard`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: '',
    });
    expect(isSameOriginFormPost(request)).toBe(true);
  });

  test('rejects cross-site Fetch Metadata, mismatched or null Origin, and missing origin headers', () => {
    expect(
      isSameOriginFormPost(
        makeFormRequest('/auth/login', {}, { 'sec-fetch-site': 'cross-site' })
      )
    ).toBe(false);
    expect(
      isSameOriginFormPost(
        makeFormRequest('/auth/login', {}, { origin: 'https://evil.example' })
      )
    ).toBe(false);
    expect(
      isSameOriginFormPost(
        makeFormRequest('/auth/login', {}, { origin: 'null' })
      )
    ).toBe(false);
    expect(
      isSameOriginFormPost(
        new Request(`${ORIGIN}/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: '',
        })
      )
    ).toBe(false);
  });
});

describe('createAuthFormHandlers', () => {
  test('blocks cross-origin POST and non-form media types before invoking authHandler', async () => {
    const authHandler = vi.fn();
    const { handleLoginFormPost } = createAuthFormHandlers({
      authHandler,
      getLocalizedPath: (path) => path,
      isCredentialAuthEnabled: () => true,
    });

    const crossOrigin = await handleLoginFormPost(
      makeFormRequest(
        '/auth/login',
        { email: 'user@example.test', password: 'Password123!' },
        { origin: 'https://attacker.example', 'sec-fetch-site': 'cross-site' }
      )
    );
    expect(crossOrigin.status).toBe(403);

    const jsonPost = await handleLoginFormPost(
      new Request(`${ORIGIN}/auth/login`, {
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          email: 'user@example.test',
          password: 'Password123!',
        }),
      })
    );
    expect(jsonPost.status).toBe(415);
    expect(authHandler).not.toHaveBeenCalled();
  });

  test('rejects oversized form payloads with 413', async () => {
    const authHandler = vi.fn();
    const { handleLoginFormPost } = createAuthFormHandlers({
      authHandler,
      getLocalizedPath: (path) => path,
      isCredentialAuthEnabled: () => true,
    });

    const response = await handleLoginFormPost(
      makeFormRequest('/auth/login', {
        email: 'user@example.test',
        password: 'a'.repeat(20 * 1024),
      })
    );
    expect(response.status).toBe(413);
    expect(authHandler).not.toHaveBeenCalled();
  });

  test('signs in via Better Auth, forwards cookies, strips extra fields, and redirects safely', async () => {
    let forwardedRequest: Request | undefined;
    let forwardedBody: Record<string, unknown> | undefined;
    const { handleLoginFormPost } = createAuthFormHandlers({
      authHandler: async (request) => {
        forwardedRequest = request;
        forwardedBody = (await request.json()) as Record<string, unknown>;
        const headers = new Headers({ 'content-type': 'application/json' });
        headers.append(
          'set-cookie',
          'better-auth.session_token=tok1; Path=/; HttpOnly'
        );
        headers.append(
          'set-cookie',
          'better-auth.session_data=data1; Path=/; HttpOnly'
        );
        return new Response(JSON.stringify({ token: 'tok1' }), {
          status: 200,
          headers,
        });
      },
      getLocalizedPath: (path) => path,
      isCredentialAuthEnabled: () => true,
    });

    const response = await handleLoginFormPost(
      makeFormRequest('/auth/login', {
        email: ' user@example.test ',
        password: ' SecretPassword123! ',
        callbackUrl: '/settings/profile?tab=security',
        customerId: 'cus_injected',
      })
    );

    expect(forwardedRequest?.url).toBe(`${ORIGIN}/api/auth/sign-in/email`);
    expect(forwardedRequest?.headers.get('origin')).toBe(ORIGIN);
    expect(forwardedRequest?.headers.get('sec-fetch-site')).toBe('same-origin');
    expect(forwardedBody).toEqual({
      email: 'user@example.test',
      password: ' SecretPassword123! ',
      callbackURL: `${ORIGIN}/settings/profile?tab=security`,
    });

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(
      '/settings/profile?tab=security'
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.getSetCookie()).toEqual([
      'better-auth.session_token=tok1; Path=/; HttpOnly',
      'better-auth.session_data=data1; Path=/; HttpOnly',
    ]);
  });

  test('falls back to localized dashboard when callbackUrl is external', async () => {
    let forwardedBody: Record<string, unknown> | undefined;
    const { handleLoginFormPost } = createAuthFormHandlers({
      authHandler: async (request) => {
        forwardedBody = (await request.json()) as Record<string, unknown>;
        return Response.json({ token: 'tok1' });
      },
      getLocalizedPath: (path) => `/zh${path}`,
      isCredentialAuthEnabled: () => true,
    });

    const response = await handleLoginFormPost(
      makeFormRequest('/zh/auth/login', {
        email: 'user@example.test',
        password: 'SecretPassword123!',
        callbackUrl: 'https://evil.example/steal',
      })
    );

    expect(forwardedBody?.callbackURL).toBe(`${ORIGIN}/zh/dashboard`);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/zh/dashboard');
  });

  test('redirects login errors back without leaking credentials in the URL', async () => {
    const { handleLoginFormPost } = createAuthFormHandlers({
      authHandler: async () =>
        Response.json(
          {
            code: 'INVALID_EMAIL_OR_PASSWORD',
            message: 'Invalid email or password',
          },
          { status: 401 }
        ),
      getLocalizedPath: (path) => path,
      isCredentialAuthEnabled: () => true,
    });

    const secret = 'SuperSecretPassword999!';
    const response = await handleLoginFormPost(
      makeFormRequest('/auth/login', {
        email: 'victim@example.test',
        password: secret,
        callbackUrl: '/settings/billing',
      })
    );

    expect(response.status).toBe(303);
    const location = response.headers.get('location') ?? '';
    expect(location).toBe(
      '/auth/login?callbackUrl=%2Fsettings%2Fbilling&error=invalid_email_or_password'
    );
    expect(location).not.toContain('victim@example.test');
    expect(location).not.toContain(secret);
  });

  test('returns 403 directly if Better Auth rejects CSRF/origin', async () => {
    const { handleLoginFormPost } = createAuthFormHandlers({
      authHandler: async () =>
        Response.json(
          { code: 'INVALID_ORIGIN', message: 'Invalid origin' },
          { status: 403 }
        ),
      getLocalizedPath: (path) => path,
      isCredentialAuthEnabled: () => true,
    });

    const response = await handleLoginFormPost(
      makeFormRequest('/auth/login', {
        email: 'user@example.test',
        password: 'Password123!',
      })
    );
    expect(response.status).toBe(403);
  });

  test('redirects back with error when credential auth is disabled', async () => {
    const authHandler = vi.fn();
    const { handleLoginFormPost, handleRegisterFormPost } =
      createAuthFormHandlers({
        authHandler,
        getLocalizedPath: (path) => path,
        isCredentialAuthEnabled: () => false,
      });

    const loginRes = await handleLoginFormPost(
      makeFormRequest('/auth/login', {
        email: 'user@example.test',
        password: 'Password123!',
      })
    );
    expect(loginRes.status).toBe(303);
    expect(loginRes.headers.get('location')).toBe(
      '/auth/login?error=email_password_disabled'
    );

    const registerRes = await handleRegisterFormPost(
      makeFormRequest('/auth/register', {
        name: 'User',
        email: 'user@example.test',
        password: 'Password123!',
      })
    );
    expect(registerRes.status).toBe(303);
    expect(registerRes.headers.get('location')).toBe(
      '/auth/register?error=email_password_sign_up_disabled'
    );
    expect(authHandler).not.toHaveBeenCalled();
  });

  test('validates registration fields and redirects to check_email on verification-gated signup', async () => {
    let forwardedBody: Record<string, unknown> | undefined;
    const authHandler = vi.fn(async (request: Request) => {
      forwardedBody = (await request.json()) as Record<string, unknown>;
      return Response.json({ token: null, user: { id: 'u1' } });
    });
    const { handleRegisterFormPost } = createAuthFormHandlers({
      authHandler,
      getLocalizedPath: (path) => `/zh${path}`,
      isCredentialAuthEnabled: () => true,
    });

    const shortPw = await handleRegisterFormPost(
      makeFormRequest('/zh/auth/register', {
        name: 'Test User',
        email: 'new@example.test',
        password: 'short',
      })
    );
    expect(shortPw.status).toBe(303);
    expect(shortPw.headers.get('location')).toBe(
      '/zh/auth/register?error=password_too_short'
    );
    expect(authHandler).not.toHaveBeenCalled();

    const okRes = await handleRegisterFormPost(
      makeFormRequest('/zh/auth/register', {
        name: 'Test User',
        email: 'new@example.test',
        password: 'ValidPassword123!',
        callbackUrl: '/zh/settings/profile',
        customerId: 'cus_attacker',
        role: 'admin',
      })
    );
    expect(authHandler).toHaveBeenCalledTimes(1);
    expect(forwardedBody).toEqual({
      name: 'Test User',
      email: 'new@example.test',
      password: 'ValidPassword123!',
      callbackURL: `${ORIGIN}/zh/settings/profile`,
    });
    expect(okRes.status).toBe(303);
    const location = okRes.headers.get('location') ?? '';
    expect(location).toBe(
      '/zh/auth/register?callbackUrl=%2Fzh%2Fsettings%2Fprofile&status=check_email'
    );
    expect(location).not.toContain('new@example.test');
    expect(location).not.toContain('ValidPassword123!');
  });
});
