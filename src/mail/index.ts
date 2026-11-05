import { recordAuthEmail } from './e2e-inbox';
import { websiteConfig } from '@/config/website';
import type {
  MailProvider,
  MailProviderName,
  SendEmailResult,
  SendRawEmailParams,
  SendTemplateParams,
} from './types';
import { ResendProvider } from './provider/resend';
import { CloudflareProvider } from './provider/cloudflare';
import { logOperationalEvent } from '@/lib/observability';

let mailProvider: MailProvider | null = null;

type ProviderFactory = () => MailProvider;

const providerRegistry: Record<MailProviderName, ProviderFactory> = {
  resend: () => new ResendProvider(),
  cloudflare: () => new CloudflareProvider(),
};

function createProvider(): MailProvider {
  const name = websiteConfig.mail?.provider;
  if (!name) throw new Error('mail.provider is required in websiteConfig.');
  const factory = providerRegistry[name as MailProviderName];
  if (!factory) {
    throw new Error(`Unsupported mail provider: ${name}.`);
  }
  return factory();
}

/**
 * Get the mail provider (lazy-initialized on first use)
 */
export function getMailProvider(): MailProvider {
  if (!mailProvider) mailProvider = createProvider();
  return mailProvider;
}

/**
 * Send email using the configured mail provider.
 * Returns { success, messageId?, error? } so callers can distinguish
 * "feature disabled" from "send failed" and access error details.
 */
export async function sendEmail(
  params: SendTemplateParams | SendRawEmailParams
): Promise<SendEmailResult> {
  // Local E2E must never contact an external mail provider.
  if (import.meta.env.DEV && import.meta.env.MODE === 'e2e') {
    if (
      'template' in params &&
      (params.template === 'deleteAccount' ||
        params.template === 'forgotPassword') &&
      typeof params.context.url === 'string'
    ) {
      recordAuthEmail(params.template, params.to, params.context.url);
    }
    return {
      success: /^e2e-.*@example\.test$/.test(params.to),
      error: 'Local test mail only',
    };
  }
  if (!websiteConfig.mail?.enable) {
    return { success: false, error: 'Mail feature is disabled' };
  }
  try {
    const provider = getMailProvider();
    const result =
      'template' in params
        ? await provider.sendTemplate(params)
        : await provider.sendRawEmail(params);
    if (!result.success) {
      logOperationalEvent.error('mail.send_failed');
    }
    return result;
  } catch (error) {
    logOperationalEvent.error('mail.unexpected_error');
    return { success: false, error };
  }
}
