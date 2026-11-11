import { describe, expect, it } from 'vitest';
import { getRuntimeConfigIssues } from '@/env/runtime-config';
import type { WebsiteConfig } from '@/types';

const bindings = { DB: {}, BUCKET: {}, CACHE: {} };
const fromEmail = 'Example <support@example.test>';
const modules = [
  'mail',
  'newsletter',
  'notification',
  'payment',
  'storage',
  'cache',
] as const;
const providerCases = [
  ['mail', 'resend', ['RESEND_API_KEY']],
  ['mail', 'cloudflare', ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN']],
  ['newsletter', 'resend', ['RESEND_API_KEY']],
  ['newsletter', 'beehiiv', ['BEEHIIV_API_KEY', 'BEEHIIV_PUBLICATION_ID']],
  ['newsletter', 'mailcheap', ['MAILCHEAP_API_KEY', 'MAILCHEAP_NEWSLETTER_ID']],
  ['notification', 'discord', ['DISCORD_WEBHOOK_URL']],
  ['notification', 'feishu', ['FEISHU_WEBHOOK_URL']],
  ['payment', 'stripe', ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']],
  ['payment', 'creem', ['CREEM_API_KEY', 'CREEM_WEBHOOK_SECRET']],
  ['payment', 'waffo', ['WAFFO_MERCHANT_ID', 'WAFFO_PRIVATE_KEY']],
] as const;

function providerConfig(module: (typeof modules)[number], provider?: string) {
  return { [module]: { enable: true, provider, fromEmail } };
}

describe('runtime configuration diagnostics', () => {
  it('accepts website config without requiring absent modules', () => {
    const config: WebsiteConfig = {};
    expect(getRuntimeConfigIssues(config, {}, { DB: {} })).toEqual([]);
  });

  it('skips every disabled module, including invalid provider selections', () => {
    const config = {
      ...Object.fromEntries(
        modules.map((module) => [
          module,
          { enable: false, provider: 'unsupported' },
        ])
      ),
      auth: { enable: false, enableGoogleLogin: true },
    };
    expect(
      getRuntimeConfigIssues(config, {}, { DB: {} }, { production: true })
    ).toEqual([]);
  });

  for (const [module, provider, keys] of providerCases) {
    describe(`${module}/${provider}`, () => {
      const config = providerConfig(module, provider);
      const secrets = Object.fromEntries(
        keys.map((key) => [key, 'configured'])
      );

      it('requires only its selected provider credentials', () => {
        expect(getRuntimeConfigIssues(config, secrets, bindings)).toEqual([]);
      });

      for (const field of keys) {
        it.each([
          undefined,
          '',
          ' \t\n',
        ])(`reports absent or blank ${field} (%j)`, (value) => {
          expect(
            getRuntimeConfigIssues(
              config,
              { ...secrets, [field]: value },
              bindings
            )
          ).toEqual([{ module, field, code: 'missing' }]);
        });
      }
    });
  }

  for (const module of modules) {
    it.each([
      undefined,
      '',
      ' \t\n',
    ])(`reports an enabled ${module} without a provider (%j)`, (provider) => {
      expect(
        getRuntimeConfigIssues(providerConfig(module, provider), {}, bindings)
      ).toEqual([{ module, field: `${module}.provider`, code: 'missing' }]);
    });

    it.each([
      'unsupported',
      'constructor',
      '__proto__',
    ])(`reports an unsupported ${module} provider (%s)`, (provider) => {
      expect(
        getRuntimeConfigIssues(providerConfig(module, provider), {}, bindings)
      ).toEqual([
        { module, field: `${module}.provider`, code: 'unsupported_provider' },
      ]);
    });
  }

  it.each([
    undefined,
    '',
    ' \n',
  ])('requires a nonblank mail sender (%j)', (sender) => {
    expect(
      getRuntimeConfigIssues(
        { mail: { enable: true, provider: 'resend', fromEmail: sender } },
        { RESEND_API_KEY: 'configured' },
        bindings
      )
    ).toEqual([{ module: 'mail', field: 'mail.fromEmail', code: 'missing' }]);
  });

  it.each([
    [true, false],
    [false, true],
    [true, true],
  ])('shares Resend with mail=%s and newsletter=%s', (mail, newsletter) => {
    const config = {
      mail: { enable: mail, provider: 'resend', fromEmail },
      newsletter: { enable: newsletter, provider: 'resend' },
    };
    expect(getRuntimeConfigIssues(config, {}, bindings)).toEqual(
      [mail ? 'mail' : null, newsletter ? 'newsletter' : null]
        .filter(Boolean)
        .map((module) => ({ module, field: 'RESEND_API_KEY', code: 'missing' }))
    );
    expect(
      getRuntimeConfigIssues(config, { RESEND_API_KEY: 'configured' }, bindings)
    ).toEqual([]);
  });

  it('reports the base DB binding even with all modules absent', () => {
    expect(getRuntimeConfigIssues({}, {}, {})).toEqual([
      { module: 'db', field: 'DB', code: 'missing' },
    ]);
  });

  it.each([
    ['storage', 'r2', 'BUCKET'],
    ['cache', 'kv', 'CACHE'],
  ] as const)('checks the enabled %s binding', (module, provider, field) => {
    const config = providerConfig(module, provider);
    for (const value of [undefined, null]) {
      expect(
        getRuntimeConfigIssues(config, {}, { ...bindings, [field]: value })
      ).toEqual([{ module, field, code: 'missing' }]);
    }
    expect(getRuntimeConfigIssues(config, {}, bindings)).toEqual([]);
  });

  it('reports all missing bindings together', () => {
    expect(
      getRuntimeConfigIssues(
        {
          storage: { enable: true, provider: 'r2' },
          cache: { enable: true, provider: 'kv' },
        },
        {},
        {}
      )
    ).toEqual([
      { module: 'db', field: 'DB', code: 'missing' },
      { module: 'storage', field: 'BUCKET', code: 'missing' },
      { module: 'cache', field: 'CACHE', code: 'missing' },
    ]);
  });

  it('does not return input values or modify the supplied configuration', () => {
    const config = Object.freeze({
      mail: Object.freeze({
        enable: true,
        provider: 'private-provider-value',
        fromEmail: 'private-sender@example.test',
      }),
      notification: Object.freeze({ enable: true, provider: 'discord' }),
      payment: Object.freeze({ enable: true, provider: 'waffo' }),
    });
    const secrets = Object.freeze({
      DISCORD_WEBHOOK_URL: 'https://example.test/private-webhook-token',
      WAFFO_PRIVATE_KEY: '  private-key-with-whitespace\n',
    });
    const frozenBindings = Object.freeze({ DB: {} });
    const before = JSON.stringify({ config, secrets, frozenBindings });
    const issues = getRuntimeConfigIssues(config, secrets, frozenBindings);
    expect(issues).toEqual([
      { module: 'mail', field: 'mail.provider', code: 'unsupported_provider' },
      { module: 'payment', field: 'WAFFO_MERCHANT_ID', code: 'missing' },
    ]);
    expect(JSON.stringify({ config, secrets, frozenBindings })).toBe(before);
    expect(JSON.stringify(issues)).not.toMatch(/private-|example\.test/);
  });
});

describe('auth runtime configuration', () => {
  const config = { auth: { enable: true } };

  it.each([
    undefined,
    '',
    ' \n',
  ])('requires the production auth secret (%j)', (secret) => {
    expect(
      getRuntimeConfigIssues(config, { BETTER_AUTH_SECRET: secret }, bindings, {
        production: true,
      })
    ).toEqual([
      { module: 'auth', field: 'BETTER_AUTH_SECRET', code: 'missing' },
    ]);
  });

  it.each([
    'better-auth-secret',
    'better-auth-secret-12345678901234567890',
  ])('identifies a known production placeholder (%s)', (secret) => {
    expect(
      getRuntimeConfigIssues(config, { BETTER_AUTH_SECRET: secret }, bindings, {
        production: true,
      })
    ).toEqual([
      { module: 'auth', field: 'BETTER_AUTH_SECRET', code: 'default_secret' },
    ]);
  });

  it('does not impose a new secret length restriction', () => {
    expect(
      getRuntimeConfigIssues(
        config,
        { BETTER_AUTH_SECRET: 'short' },
        bindings,
        {
          production: true,
        }
      )
    ).toEqual([]);
  });

  it.each([
    undefined,
    'better-auth-secret',
  ])('preserves development without production secret checks (%j)', (secret) => {
    expect(
      getRuntimeConfigIssues(config, { BETTER_AUTH_SECRET: secret }, bindings)
    ).toEqual([]);
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])('checks Google only with auth=%s and Google=%s', (enable, google) => {
    expect(
      getRuntimeConfigIssues(
        { auth: { enable, enableGoogleLogin: google } },
        {},
        bindings
      )
    ).toEqual(
      enable && google
        ? [
            { module: 'auth', field: 'GOOGLE_CLIENT_ID', code: 'missing' },
            { module: 'auth', field: 'GOOGLE_CLIENT_SECRET', code: 'missing' },
          ]
        : []
    );
  });

  it.each([
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
  ])('reports missing or blank %s independently', (field) => {
    for (const value of [undefined, '', ' \t']) {
      expect(
        getRuntimeConfigIssues(
          { auth: { enable: true, enableGoogleLogin: true } },
          {
            GOOGLE_CLIENT_ID: 'configured',
            GOOGLE_CLIENT_SECRET: 'configured',
            [field]: value,
          },
          bindings
        )
      ).toEqual([{ module: 'auth', field, code: 'missing' }]);
    }
  });

  it('does not require extension, AI or unrelated provider credentials', () => {
    expect(
      getRuntimeConfigIssues(
        { auth: { enable: true, enableGoogleLogin: true } },
        {
          BETTER_AUTH_SECRET: 'configured',
          GOOGLE_CLIENT_ID: 'configured',
          GOOGLE_CLIENT_SECRET: 'configured',
        },
        { DB: {} },
        { production: true }
      )
    ).toEqual([]);
  });
});
