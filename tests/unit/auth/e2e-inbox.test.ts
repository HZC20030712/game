import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  clearAuthEmails,
  getAuthEmail,
  recordAuthEmail,
} from '@/mail/e2e-inbox';

const email = 'e2e-inbox@example.test';

beforeEach(() => {
  vi.stubEnv('DEV', true);
  vi.stubEnv('MODE', 'e2e');
  clearAuthEmails();
});
afterEach(() => {
  clearAuthEmails();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('isolates reset and deletion links by template and recipient', () => {
  recordAuthEmail('forgotPassword', email, 'https://example.test/reset');
  recordAuthEmail('deleteAccount', email, 'https://example.test/delete');
  expect(getAuthEmail('forgotPassword', email)).toBe(
    'https://example.test/reset'
  );
  expect(getAuthEmail('deleteAccount', email)).toBe(
    'https://example.test/delete'
  );
  expect(getAuthEmail('forgotPassword', 'e2e-other@example.test')).toBeNull();
  clearAuthEmails();
  expect(getAuthEmail('forgotPassword', email)).toBeNull();
  expect(getAuthEmail('deleteAccount', email)).toBeNull();
});

it.each([
  [false, 'e2e'],
  [true, 'development'],
  [false, 'production'],
] as const)('does not read or record links when DEV=%s and MODE=%s', (dev, mode) => {
  recordAuthEmail('forgotPassword', email, 'https://example.test/reset');
  vi.stubEnv('DEV', dev);
  vi.stubEnv('MODE', mode);
  expect(getAuthEmail('forgotPassword', email)).toBeNull();
  recordAuthEmail(
    'forgotPassword',
    'e2e-blocked@example.test',
    'https://example.test/blocked'
  );
  vi.stubEnv('DEV', true);
  vi.stubEnv('MODE', 'e2e');
  expect(getAuthEmail('forgotPassword', 'e2e-blocked@example.test')).toBeNull();
});

it.each([
  'user@example.test',
  'e2e-user@example.com',
])('does not record mail for %s', (recipient) => {
  recordAuthEmail('forgotPassword', recipient, 'https://example.test/reset');
  expect(getAuthEmail('forgotPassword', recipient)).toBeNull();
});

it('expires captured links after fifteen minutes', () => {
  vi.useFakeTimers();
  recordAuthEmail('forgotPassword', email, 'https://example.test/reset');
  vi.advanceTimersByTime(15 * 60_000);
  expect(getAuthEmail('forgotPassword', email)).toBeNull();
});
