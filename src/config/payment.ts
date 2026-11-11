import * as z from 'zod';
import type { PaymentConfig } from '@/types';
import type { getMessageList } from '@/lib/locale';
import type { m } from '@/locale/paraglide/messages';

export const paymentProviderSchema = z
  .enum(['stripe', 'creem', 'waffo', ''])
  .default('');

type PaymentLocale = {
  m: typeof m;
  getMessageList: typeof getMessageList;
};

/**
 * Complete payment configuration, shared by the website and build validation.
 * The website supplies locale helpers; build validation needs no generated
 * messages. Getters resolve display text in the current request's locale.
 */
export function createPaymentConfig(
  env: Record<string, string | undefined>,
  locale?: PaymentLocale
) {
  const provider = paymentProviderSchema.parse(env.VITE_PAYMENT_PROVIDER);
  const providerPriceIds = {
    stripe: {
      proMonthly: env.VITE_STRIPE_PRICE_PRO_MONTHLY,
      proYearly: env.VITE_STRIPE_PRICE_PRO_YEARLY,
      lifetime: env.VITE_STRIPE_PRICE_LIFETIME,
    },
    creem: {
      proMonthly: env.VITE_CREEM_PRODUCT_PRO_MONTHLY,
      proYearly: env.VITE_CREEM_PRODUCT_PRO_YEARLY,
      lifetime: env.VITE_CREEM_PRODUCT_LIFETIME,
    },
    waffo: {
      proMonthly: env.VITE_WAFFO_PRODUCT_PRO_MONTHLY,
      proYearly: env.VITE_WAFFO_PRODUCT_PRO_YEARLY,
      lifetime: env.VITE_WAFFO_PRODUCT_LIFETIME,
    },
  };
  const priceIds = provider ? providerPriceIds[provider] : undefined;

  return {
    enable: provider !== '',
    provider: provider || undefined,
    price: {
      plans: {
        free: {
          id: 'free',
          get name() {
            return locale?.m.pricing_plans_free_name();
          },
          get description() {
            return locale?.m.pricing_plans_free_description();
          },
          get features() {
            return (
              locale?.getMessageList(locale.m.pricing_plans_free_features()) ??
              []
            );
          },
          get limits() {
            return (
              locale?.getMessageList(locale.m.pricing_plans_free_limits()) ?? []
            );
          },
          prices: [],
          isFree: true,
          isLifetime: false,
        },
        pro: {
          id: 'pro',
          get name() {
            return locale?.m.pricing_plans_pro_name();
          },
          get description() {
            return locale?.m.pricing_plans_pro_description();
          },
          get features() {
            return (
              locale?.getMessageList(locale.m.pricing_plans_pro_features()) ??
              []
            );
          },
          get limits() {
            return (
              locale?.getMessageList(locale.m.pricing_plans_pro_limits()) ?? []
            );
          },
          prices: [
            {
              type: 'subscription',
              priceId: priceIds?.proMonthly ?? '',
              amount: 990,
              currency: 'USD',
              interval: 'month',
              allowPromotionCode: true,
            },
            {
              type: 'subscription',
              priceId: priceIds?.proYearly ?? '',
              amount: 9900,
              currency: 'USD',
              interval: 'year',
              allowPromotionCode: true,
            },
          ],
          isFree: false,
          isLifetime: false,
          popular: true,
        },
        lifetime: {
          id: 'lifetime',
          get name() {
            return locale?.m.pricing_plans_lifetime_name();
          },
          get description() {
            return locale?.m.pricing_plans_lifetime_description();
          },
          get features() {
            return (
              locale?.getMessageList(
                locale.m.pricing_plans_lifetime_features()
              ) ?? []
            );
          },
          get limits() {
            return (
              locale?.getMessageList(
                locale.m.pricing_plans_lifetime_limits()
              ) ?? []
            );
          },
          prices: [
            {
              type: 'one_time',
              priceId: priceIds?.lifetime ?? '',
              amount: 19900,
              currency: 'USD',
              allowPromotionCode: true,
            },
          ],
          isFree: false,
          isLifetime: true,
        },
      },
    },
  } satisfies PaymentConfig;
}

/** Reject missing IDs only for prices that customers can purchase. */
export function validatePaymentConfig(config: PaymentConfig) {
  if (!config.enable) return;

  const missingPrices = Object.values(config.price?.plans ?? {})
    .filter((plan) => !plan.isFree && !plan.disabled)
    .flatMap((plan) =>
      plan.prices
        .filter((price) => !price.disabled && !price.priceId.trim())
        .map((price) => `${plan.id}/${price.interval ?? price.type}`)
    );

  if (missingPrices.length > 0) {
    throw new Error(
      `Missing payment price/product IDs for ${config.provider}: ${missingPrices.join(', ')}. ` +
        'Set the matching VITE_* price/product variables in the build environment. See docs/env.md.'
    );
  }
}
