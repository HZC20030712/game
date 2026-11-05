// Local-only inbox for auth journeys. Production requests never record or
// read mail here; the fixture route also requires its existing E2E secret.
type AuthEmailTemplate = 'deleteAccount' | 'forgotPassword';
const authEmails = new Map<string, { url: string; expiresAt: number }>();

export function recordAuthEmail(
  template: AuthEmailTemplate,
  email: string,
  url: string
) {
  if (!import.meta.env.DEV || import.meta.env.MODE !== 'e2e') return;
  if (!/^e2e-.*@example\.test$/.test(email)) return;
  if (authEmails.size >= 100) authEmails.clear();
  authEmails.set(`${template}:${email}`, {
    url,
    expiresAt: Date.now() + 15 * 60_000,
  });
}

export function getAuthEmail(
  template: AuthEmailTemplate,
  email: string
): string | null {
  if (!import.meta.env.DEV || import.meta.env.MODE !== 'e2e') return null;
  if (!/^e2e-.*@example\.test$/.test(email)) return null;
  const message = authEmails.get(`${template}:${email}`);
  if (!message || message.expiresAt <= Date.now()) return null;
  return message.url;
}

export function clearAuthEmails() {
  authEmails.clear();
}
