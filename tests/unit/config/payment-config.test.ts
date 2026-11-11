import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPaymentConfig, validatePaymentConfig } from '@/config/payment';
import { paymentConfigValidation } from '@/config/payment-build';
import type { PaymentConfig } from '@/types';

const providerKeys = {
  stripe: [
    'VITE_STRIPE_PRICE_PRO_MONTHLY',
    'VITE_STRIPE_PRICE_PRO_YEARLY',
    'VITE_STRIPE_PRICE_LIFETIME',
  ],
  creem: [
    'VITE_CREEM_PRODUCT_PRO_MONTHLY',
    'VITE_CREEM_PRODUCT_PRO_YEARLY',
    'VITE_CREEM_PRODUCT_LIFETIME',
  ],
  waffo: [
    'VITE_WAFFO_PRODUCT_PRO_MONTHLY',
    'VITE_WAFFO_PRODUCT_PRO_YEARLY',
    'VITE_WAFFO_PRODUCT_LIFETIME',
  ],
};

function validEnv(provider: keyof typeof providerKeys) {
  return {
    VITE_PAYMENT_PROVIDER: provider,
    ...Object.fromEntries(
      providerKeys[provider].map((key, index) => [key, `fake-id-${index}`])
    ),
  };
}

describe('payment build configuration', () => {
  it.each([undefined, ''])('allows disabled payments (%s)', (provider) => {
    expect(() =>
      validatePaymentConfig(
        createPaymentConfig({ VITE_PAYMENT_PROVIDER: provider })
      )
    ).not.toThrow();
  });

  it('rejects unknown providers', () => {
    expect(() =>
      createPaymentConfig({ VITE_PAYMENT_PROVIDER: 'unknown' })
    ).toThrow();
  });

  for (const provider of ['stripe', 'creem', 'waffo'] as const) {
    it(`requires only the selected provider (${provider})`, () => {
      const config = createPaymentConfig(validEnv(provider));
      expect(config.provider).toBe(provider);
      expect(
        config.price.plans.pro.prices.map((price) => price.priceId)
      ).toEqual(['fake-id-0', 'fake-id-1']);
      expect(config.price.plans.lifetime.prices[0].priceId).toBe('fake-id-2');
      expect(() => validatePaymentConfig(config)).not.toThrow();
    });

    for (const key of providerKeys[provider]) {
      it.each([
        undefined,
        '',
        ' \t ',
      ])(`rejects missing ${key} (%s)`, (value) => {
        const config = createPaymentConfig({
          ...validEnv(provider),
          [key]: value,
        });
        expect(() => validatePaymentConfig(config)).toThrow(
          `Missing payment price/product IDs for ${provider}`
        );
      });
    }
  }

  it('ignores disabled plans and prices, including legacy empty IDs', () => {
    const config: PaymentConfig = createPaymentConfig({
      VITE_PAYMENT_PROVIDER: 'waffo',
      VITE_WAFFO_PRODUCT_PRO_MONTHLY: 'fake-monthly',
    });
    const plans = config.price!.plans;
    plans.lifetime.disabled = true;
    plans.pro.prices[1].disabled = true;
    expect(() => validatePaymentConfig(config)).not.toThrow();

    plans.pro.prices[1].disabled = false;
    expect(() => validatePaymentConfig(config)).toThrow('pro/year');
  });

  it('ignores free plans and removed paid plans', () => {
    const config: PaymentConfig = createPaymentConfig({
      VITE_PAYMENT_PROVIDER: 'waffo',
    });
    config.price!.plans.pro.isFree = true;
    const { lifetime: _lifetime, ...plans } = config.price!.plans;
    expect(() =>
      validatePaymentConfig({ ...config, price: { plans } })
    ).not.toThrow();
  });

  it('forwards all provider price/product IDs through the deploy workflow', () => {
    const workflow = readFileSync(
      new URL('../../../.github/workflows/deploy.yml', import.meta.url),
      'utf8'
    );
    for (const key of Object.values(providerKeys).flat()) {
      expect(workflow).toContain(`      ${key}: \${{ secrets.${key} }}`);
    }
  });
});

describe('Vite payment validation hook', () => {
  const directories: string[] = [];

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  function fixture(values: Record<string, string>) {
    for (const key of [
      'VITE_PAYMENT_PROVIDER',
      ...Object.values(providerKeys).flat(),
    ]) {
      vi.stubEnv(key, undefined);
    }
    const directory = mkdtempSync(join(tmpdir(), 'payment-config-'));
    directories.push(directory);
    writeFileSync(
      join(directory, '.env.production'),
      Object.entries(values)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
    );
    return {
      configFile: false as const,
      root: directory,
      envDir: directory,
      mode: 'production',
      plugins: [paymentConfigValidation()],
    };
  }

  it('stops production builds with missing selected-provider IDs', async () => {
    const config = fixture({ VITE_PAYMENT_PROVIDER: 'waffo' });
    await expect(resolveConfig(config, 'build')).rejects.toThrow(
      'Missing payment price/product IDs for waffo: pro/month, pro/year, lifetime/one_time'
    );
  });

  it('loads production IDs without other providers or runtime secrets', async () => {
    const config = fixture(validEnv('waffo'));
    await expect(resolveConfig(config, 'build')).resolves.toMatchObject({
      command: 'build',
    });
  });

  it('uses CI variables before file values, including empty CI secrets', async () => {
    const config = fixture(validEnv('waffo'));
    vi.stubEnv('VITE_WAFFO_PRODUCT_LIFETIME', '');
    await expect(resolveConfig(config, 'build')).rejects.toThrow(
      'lifetime/one_time'
    );
  });

  it('allows a build with payments disabled', async () => {
    const config = fixture({ VITE_PAYMENT_PROVIDER: '' });
    await expect(resolveConfig(config, 'build')).resolves.toMatchObject({
      command: 'build',
    });
  });

  it('does not enforce payment IDs when serving the app', async () => {
    const config = fixture({ VITE_PAYMENT_PROVIDER: 'waffo' });
    await expect(resolveConfig(config, 'serve')).resolves.toMatchObject({
      command: 'serve',
    });
  });
});
