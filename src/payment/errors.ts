/** Find D1 unique-constraint failures through Drizzle's wrapped causes. */
export function isUniqueConstraintError(error: unknown): boolean {
  const visited = new Set<object>();
  let current = error;

  while (typeof current === 'object' && current !== null) {
    if (visited.has(current)) return false;
    visited.add(current);

    if (
      'message' in current &&
      typeof current.message === 'string' &&
      /\bunique constraint failed:/i.test(current.message)
    ) {
      return true;
    }
    current = 'cause' in current ? current.cause : undefined;
  }

  return false;
}

export class InvalidWebhookSignatureError extends Error {
  override name = 'InvalidWebhookSignatureError';

  constructor(provider = 'Stripe') {
    super(`Invalid ${provider} webhook signature`);
  }
}
