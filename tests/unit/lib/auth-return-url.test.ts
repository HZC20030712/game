import { describe, expect, it } from 'vitest';
import {
  getAuthCallbackUrl,
  getSafeAuthReturnUrl,
} from '@/lib/auth-return-url';

describe('getSafeAuthReturnUrl', () => {
  it.each([
    '/',
    '/settings/profile',
    '/zh/settings/billing?tab=invoices#latest',
    '/settings/files?name=hello%20world&tag=%E4%B8%AD%E6%96%87#upload',
    '/settings/files?name=100%25',
    '/settings/files?next=https%3A%2F%2Fexample.test',
    '/author',
  ])('preserves a local destination: %s', (path) => {
    expect(getSafeAuthReturnUrl(path)).toBe(path);
  });

  it.each([
    undefined,
    null,
    42,
    {},
    ['/settings'],
    '',
    'settings/profile',
    'https://example.test/settings',
    'https://return.invalid/settings',
    'javascript:alert(1)',
    '//example.test',
    '///example.test',
    '/\\example.test',
    '/settings\\profile',
    '/\n/example.test',
    '/settings?x=\t',
    '/settings#\u007f',
    '/%2fexample.test',
    '/%252fexample.test',
    '/%25252fexample.test',
    '/%5cexample.test',
    '/%255cexample.test',
    '/%00settings',
    '/settings?x=%250a',
    '/settings#%0d',
    '/auth',
    '/auth/login?callbackUrl=/settings',
    '/zh/auth/register',
    '/zh-CN/auth/login',
    '/AUTH/login',
    '/%61uth/login',
    '/zh/%2561uth/login',
    '/settings/../auth/login',
    '/settings/%2e%2e/auth/login',
    '/settings/%252e%252e/auth/login',
    '/%2e%2e//example.test',
    '/settings?x=%',
    '/%ff',
    `/%${'25'.repeat(20)}2fexample.test`,
  ])('rejects unsafe destinations: %s', (value) => {
    expect(getSafeAuthReturnUrl(value)).toBe('/dashboard');
  });

  it('normalizes harmless local dot segments', () => {
    expect(getSafeAuthReturnUrl('/settings/../dashboard?tab=1#top')).toBe(
      '/dashboard?tab=1#top'
    );
  });

  it('uses only a safe fallback, including its locale', () => {
    expect(getSafeAuthReturnUrl('//evil.test', '/zh/dashboard')).toBe(
      '/zh/dashboard'
    );
    expect(getSafeAuthReturnUrl('//evil.test', '//fallback.test')).toBe(
      '/dashboard'
    );
    expect(getSafeAuthReturnUrl(null, '/auth/login')).toBe('/dashboard');
  });
});

describe('getAuthCallbackUrl', () => {
  it('converts validated paths to absolute URLs at the auth boundary', () => {
    expect(
      getAuthCallbackUrl(
        '/zh/settings/profile?tab=account#name',
        'https://app.example.test/ignored'
      )
    ).toBe('https://app.example.test/zh/settings/profile?tab=account#name');
  });

  it.each([
    '//evil.test',
    'https://evil.test',
    '/auth/login',
    '/%252fhost',
  ])('keeps rejected input on the supplied origin: %s', (value) => {
    expect(getAuthCallbackUrl(value, 'http://localhost:3000')).toBe(
      'http://localhost:3000/dashboard'
    );
  });
});
