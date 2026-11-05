type ProviderModule =
  | 'mail'
  | 'newsletter'
  | 'notification'
  | 'payment'
  | 'storage'
  | 'cache';

type ProviderConfig = { enable?: boolean; provider?: string };

type RuntimeConfig = Partial<Record<ProviderModule, ProviderConfig>> & {
  auth?: { enable?: boolean; enableGoogleLogin?: boolean };
  mail?: ProviderConfig & { fromEmail?: string };
};

export type RuntimeConfigIssue = {
  module: ProviderModule | 'auth' | 'db';
  field: string;
  code: 'missing' | 'unsupported_provider' | 'default_secret';
};

const PROVIDER_REQUIREMENTS: Record<
  ProviderModule,
  Record<string, readonly string[]>
> = {
  mail: {
    resend: ['RESEND_API_KEY'],
    cloudflare: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
  },
  newsletter: {
    resend: ['RESEND_API_KEY'],
    beehiiv: ['BEEHIIV_API_KEY', 'BEEHIIV_PUBLICATION_ID'],
    mailcheap: ['MAILCHEAP_API_KEY', 'MAILCHEAP_NEWSLETTER_ID'],
  },
  notification: {
    discord: ['DISCORD_WEBHOOK_URL'],
    feishu: ['FEISHU_WEBHOOK_URL'],
  },
  payment: {
    stripe: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
    creem: ['CREEM_API_KEY', 'CREEM_WEBHOOK_SECRET'],
    waffo: ['WAFFO_MERCHANT_ID', 'WAFFO_PRIVATE_KEY'],
  },
  storage: { r2: ['BUCKET'] },
  cache: { kv: ['CACHE'] },
};

const DEFAULT_AUTH_SECRETS = new Set([
  'better-auth-secret',
  'better-auth-secret-12345678901234567890',
]);

function isMissing(value: string | undefined): boolean {
  return !value?.trim();
}

/**
 * Inspect supplied runtime configuration without importing Worker state or
 * initializing providers. Issues contain field names only, never input values.
 * Callers choose when to report issues; this function never blocks requests.
 */
export function getRuntimeConfigIssues(
  config: RuntimeConfig,
  secrets: Readonly<Record<string, string | undefined>>,
  bindings: { DB?: unknown; BUCKET?: unknown; CACHE?: unknown },
  { production = false }: { production?: boolean } = {}
): RuntimeConfigIssue[] {
  const issues: RuntimeConfigIssue[] = [];
  const requireSecret = (
    module: RuntimeConfigIssue['module'],
    field: string
  ) => {
    if (isMissing(secrets[field])) {
      issues.push({ module, field, code: 'missing' });
    }
  };

  if (!bindings.DB) {
    issues.push({ module: 'db', field: 'DB', code: 'missing' });
  }

  if (config.auth?.enable) {
    if (production) {
      requireSecret('auth', 'BETTER_AUTH_SECRET');
      if (DEFAULT_AUTH_SECRETS.has(secrets.BETTER_AUTH_SECRET ?? '')) {
        issues.push({
          module: 'auth',
          field: 'BETTER_AUTH_SECRET',
          code: 'default_secret',
        });
      }
    }
    if (config.auth.enableGoogleLogin) {
      requireSecret('auth', 'GOOGLE_CLIENT_ID');
      requireSecret('auth', 'GOOGLE_CLIENT_SECRET');
    }
  }

  for (const module of Object.keys(PROVIDER_REQUIREMENTS) as ProviderModule[]) {
    const moduleConfig = config[module];
    if (!moduleConfig?.enable) continue;

    if (module === 'mail' && isMissing(config.mail?.fromEmail)) {
      issues.push({ module, field: 'mail.fromEmail', code: 'missing' });
    }

    const provider = moduleConfig.provider;
    if (isMissing(provider)) {
      issues.push({ module, field: `${module}.provider`, code: 'missing' });
      continue;
    }
    const requirements = PROVIDER_REQUIREMENTS[module];
    if (!provider || !Object.hasOwn(requirements, provider)) {
      issues.push({
        module,
        field: `${module}.provider`,
        code: 'unsupported_provider',
      });
      continue;
    }

    if (module === 'storage' || module === 'cache') {
      const field = module === 'storage' ? 'BUCKET' : 'CACHE';
      if (!bindings[field]) issues.push({ module, field, code: 'missing' });
    } else {
      for (const field of requirements[provider]) requireSecret(module, field);
    }
  }

  return issues;
}

/** Report once per Worker isolate, without turning optional services into a gate. */
export function createRuntimeConfigReporter(
  report: (issues: RuntimeConfigIssue[]) => void
) {
  let checked = false;
  return (...args: Parameters<typeof getRuntimeConfigIssues>): void => {
    if (checked) return;
    checked = true;
    const issues = getRuntimeConfigIssues(...args);
    if (issues.length > 0) report(issues);
  };
}
