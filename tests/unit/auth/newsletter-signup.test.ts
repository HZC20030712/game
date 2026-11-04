import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  subscribe: vi.fn(),
  config: { newsletter: { enable: true, autoSubscribeAfterSignUp: true } },
  log: { info: vi.fn(), error: vi.fn() },
}));
vi.mock('@/newsletter', () => ({ subscribe: mocks.subscribe }));
vi.mock('@/config/website', () => ({ websiteConfig: mocks.config }));
vi.mock('@/lib/observability', () => ({ logOperationalEvent: mocks.log }));

import { subscribeVerifiedUser } from '@/auth/subscribe-verified-user';

const baseURL = 'http://localhost:3000';
const credentials = {
  email: 'e2e-newsletter@example.test',
  name: 'Newsletter User',
  password: 'test-password-123',
};

function setup(googleEmailVerified = true) {
  const sendVerificationEmail = vi.fn();
  const auth = betterAuth({
    baseURL,
    secret: 'local-newsletter-test-secret-at-least-32-characters',
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    rateLimit: { enabled: false },
    emailAndPassword: { enabled: true, requireEmailVerification: true },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail,
      afterEmailVerification: subscribeVerifiedUser,
    },
    databaseHooks: { user: { create: { after: subscribeVerifiedUser } } },
    socialProviders: {
      google: {
        clientId: 'test-google-client',
        clientSecret: 'test-google-secret',
        verifyIdToken: async () => true,
        getUserInfo: async () => ({
          user: {
            id: 'google-newsletter-user',
            email: 'e2e-google-newsletter@example.test',
            name: 'Google Newsletter User',
            emailVerified: googleEmailVerified,
          },
          data: {},
        }),
      },
    },
  });
  const post = (path: string, body: object, cookie = '') =>
    auth.handler(
      new Request(`${baseURL}/api/auth/${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseURL,
          Cookie: cookie,
        },
        body: JSON.stringify(body),
      })
    );
  const verify = () => {
    const url = sendVerificationEmail.mock.calls.at(-1)?.[0].url as string;
    expect(url).toBeTruthy();
    return auth.handler(new Request(url));
  };
  const signInGoogle = () =>
    post('sign-in/social', { provider: 'google', idToken: { token: 'test' } });
  return { auth, post, verify, signInGoogle, sendVerificationEmail };
}

beforeEach(() => {
  mocks.subscribe.mockResolvedValue(true);
  mocks.config.newsletter.enable = true;
  mocks.config.newsletter.autoSubscribeAfterSignUp = true;
});
afterEach(() => vi.unstubAllEnvs());

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
}

describe('newsletter subscription through Better Auth', () => {
  it('waits for valid verification and does not resubscribe on replay, login or profile updates', async () => {
    const { auth, post, verify, sendVerificationEmail } = setup();
    expect((await post('sign-up/email', credentials)).status).toBe(200);
    expect(mocks.subscribe).not.toHaveBeenCalled();
    expect(
      (await post('send-verification-email', { email: credentials.email }))
        .status
    ).toBe(200);
    expect(mocks.subscribe).not.toHaveBeenCalled();
    const invalid = await auth.handler(
      new Request(`${baseURL}/api/auth/verify-email?token=invalid`)
    );
    expect(invalid.status).toBeGreaterThanOrEqual(400);
    expect(mocks.subscribe).not.toHaveBeenCalled();

    const verified = await verify();
    expect(verified.status).toBe(302);
    expect(verified.headers.get('location')).toBe('/');
    expect(mocks.subscribe).toHaveBeenCalledExactlyOnceWith(credentials.email);
    // Keep the same token while the user still exists to exercise the replay guard.
    expect(sendVerificationEmail).toHaveBeenCalled();
    expect((await verify()).status).toBe(302);
    const signedIn = await post('sign-in/email', credentials);
    expect(signedIn.status).toBe(200);
    expect(
      (await post('update-user', { name: 'Updated Name' }, cookies(signedIn)))
        .status
    ).toBe(200);
    expect(mocks.subscribe).toHaveBeenCalledTimes(1);
  });

  it.each([
    true,
    false,
  ])('subscribes a new Google user only when emailVerified=%s', async (verified) => {
    const { signInGoogle } = setup(verified);
    expect((await signInGoogle()).status).toBe(200);
    if (verified) {
      expect(mocks.subscribe).toHaveBeenCalledExactlyOnceWith(
        'e2e-google-newsletter@example.test'
      );
    } else {
      expect(mocks.subscribe).not.toHaveBeenCalled();
    }
    expect((await signInGoogle()).status).toBe(200);
    expect(mocks.subscribe).toHaveBeenCalledTimes(verified ? 1 : 0);
  });

  it.each([
    'false',
    'throw',
  ] as const)('keeps verification and Google signup working when subscribe returns %s', async (failure) => {
    if (failure === 'false') mocks.subscribe.mockResolvedValue(false);
    else mocks.subscribe.mockRejectedValue(new Error('provider unavailable'));
    const { post, verify, signInGoogle } = setup();
    expect((await post('sign-up/email', credentials)).status).toBe(200);
    expect((await verify()).status).toBe(302);
    expect((await post('sign-in/email', credentials)).status).toBe(200);
    expect((await signInGoogle()).status).toBe(200);
    expect(mocks.subscribe).toHaveBeenCalledTimes(2);
    expect(mocks.log.error).toHaveBeenCalledWith(
      'auth.newsletter.subscription_failed'
    );
  });

  it.each([
    'enable',
    'autoSubscribeAfterSignUp',
  ] as const)('respects disabled %s for both auth paths', async (key) => {
    mocks.config.newsletter[key] = false;
    const { post, verify, signInGoogle } = setup();
    expect((await post('sign-up/email', credentials)).status).toBe(200);
    expect((await verify()).status).toBe(302);
    expect((await signInGoogle()).status).toBe(200);
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });

  it('does not contact the provider in local E2E mode', async () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('MODE', 'e2e');
    await subscribeVerifiedUser({
      email: credentials.email,
      emailVerified: true,
    });
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });
});
