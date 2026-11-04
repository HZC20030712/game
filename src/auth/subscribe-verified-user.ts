import type { User } from 'better-auth';
import { websiteConfig } from '@/config/website';
import { logOperationalEvent } from '@/lib/observability';
import { subscribe } from '@/newsletter';

/** Used after email verification and when a verified social user is created. */
export async function subscribeVerifiedUser(
  user: Pick<User, 'email' | 'emailVerified'>
): Promise<void> {
  if (import.meta.env.DEV && import.meta.env.MODE === 'e2e') return;
  const config = websiteConfig.newsletter;
  if (
    !user.email ||
    !user.emailVerified ||
    !config?.enable ||
    !config.autoSubscribeAfterSignUp
  ) {
    return;
  }

  try {
    if (await subscribe(user.email)) {
      logOperationalEvent.info('auth.newsletter.subscribed');
    } else {
      logOperationalEvent.error('auth.newsletter.subscription_failed');
    }
  } catch {
    // Newsletter availability must not prevent registration or verification.
    logOperationalEvent.error('auth.newsletter.subscription_failed');
  }
}
