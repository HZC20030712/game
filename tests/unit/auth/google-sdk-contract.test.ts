import { generateKeyPairSync, sign } from 'node:crypto';
import { google, verifyGoogleIdToken } from 'better-auth/social-providers';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createGoogleTokenHandlers } from '@/auth/google-token-handlers';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = {
  ...keys.publicKey.export({ format: 'jwk' }),
  kid: 'google-test',
  alg: 'RS256',
  use: 'sig',
};
const fetcher = vi.fn<typeof fetch>();
const defaultProvider = google({
  clientId: 'web-client',
  clientSecret: 'test-secret',
});
const handlers = createGoogleTokenHandlers({
  audiences: ['web-client', 'extension-client'],
  verifyGoogleIdToken,
  getDefaultUserInfo: defaultProvider.getUserInfo,
  verifyExtensionAccessToken: async () => {
    throw new Error('JWT must use installed verifier');
  },
  getExtensionUserInfo: async () => {
    throw new Error('JWT must use installed profile mapping');
  },
});
function token(
  claims: Record<string, unknown> = {},
  kid = 'google-test',
  privateKey = keys.privateKey
) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString(
    'base64url'
  );
  const body = Buffer.from(
    JSON.stringify({
      iss: 'https://accounts.google.com',
      aud: 'web-client',
      sub: 'google-user',
      iat: now,
      exp: now + 3600,
      nonce: 'expected-nonce',
      name: 'Test User',
      email: 'e2e-google@example.test',
      email_verified: true,
      ...claims,
    })
  ).toString('base64url');
  const unsigned = `${header}.${body}`;
  return `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
}

beforeEach(() => {
  // Keep the installed JWT verifier and jose implementation. Only Google's
  // certificate transport is replaced; no token or signature verdict is mocked.
  fetcher.mockImplementation(async (input) => {
    expect(new Request(input).url).toBe(
      'https://www.googleapis.com/oauth2/v3/certs'
    );
    return Response.json({ keys: [jwk] });
  });
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => vi.unstubAllGlobals());

describe('installed Google ID-token verification contract', () => {
  test.each([
    'web-client',
    'extension-client',
  ])('accepts a correctly signed token for %s', async (aud) => {
    await expect(
      handlers.verifyIdToken(token({ aud }), 'expected-nonce')
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  test.each([
    { aud: 'another-client' },
    { iss: 'https://attacker.example.test' },
    { exp: 1 },
    { iat: Math.floor(Date.now() / 1000) - 7200 },
    { nonce: 'wrong-nonce' },
  ])('rejects invalid claims %j', async (claims) => {
    await expect(
      handlers.verifyIdToken(token(claims), 'expected-nonce')
    ).resolves.toBe(false);
  });
  test('rejects a signature made by an untrusted key', async () => {
    await expect(
      handlers.verifyIdToken(token({}, 'google-test', otherKeys.privateKey))
    ).resolves.toBe(false);
  });
  test('rejects an unknown certificate ID', async () => {
    await expect(handlers.verifyIdToken(token({}, 'unknown'))).resolves.toBe(
      false
    );
  });
  test('rejects certificate transport failure', async () => {
    fetcher.mockRejectedValue(new Error('Certificate endpoint unavailable'));
    await expect(handlers.verifyIdToken(token())).resolves.toBe(false);
  });
  test.each([
    true,
    false,
  ])('preserves email_verified=%s in installed profile mapping', async (verified) => {
    const idToken = token({ email_verified: verified });
    expect(await handlers.verifyIdToken(idToken)).toBe(true);
    expect(await handlers.getUserInfo({ idToken })).toMatchObject({
      user: {
        id: 'google-user',
        email: 'e2e-google@example.test',
        emailVerified: verified,
      },
    });
  });
});
