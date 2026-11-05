// Local-only inbox for deletion journeys. Production requests never record or
// read mail here; the fixture route also requires its existing E2E secret.
const deletionEmails = new Map<string, { url: string; expiresAt: number }>();

export function recordDeletionEmail(email: string, url: string) {
  if (!import.meta.env.DEV || import.meta.env.MODE !== 'e2e') return;
  if (!/^e2e-.*@example\.test$/.test(email)) return;
  if (deletionEmails.size >= 100) deletionEmails.clear();
  deletionEmails.set(email, { url, expiresAt: Date.now() + 15 * 60_000 });
}

export function getDeletionEmail(email: string): string | null {
  if (!import.meta.env.DEV || import.meta.env.MODE !== 'e2e') return null;
  const message = deletionEmails.get(email);
  if (!message || message.expiresAt <= Date.now()) return null;
  return message.url;
}

export function clearDeletionEmails() {
  deletionEmails.clear();
}
