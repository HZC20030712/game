import { expect, it, vi } from 'vitest';
import { createPaymentConfig } from '@/config/payment';
import { getMessageList } from '@/lib/locale';
import { m } from '@/locale/paraglide/messages';
import * as runtime from '@/locale/paraglide/runtime';

it('resolves plan display text lazily after the locale changes', () => {
  const getLocale = vi.spyOn(runtime, 'getLocale').mockReturnValue('en');
  const config = createPaymentConfig(
    {
      VITE_PAYMENT_PROVIDER: 'waffo',
      VITE_WAFFO_PRODUCT_PRO_MONTHLY: 'monthly',
      VITE_WAFFO_PRODUCT_PRO_YEARLY: 'yearly',
      VITE_WAFFO_PRODUCT_LIFETIME: 'lifetime',
    },
    { m, getMessageList }
  );
  const planIds = ['free', 'pro', 'lifetime'] as const;
  const englishNames = planIds.map((id) => config.price.plans[id].name);
  const prices = planIds.map((id) => config.price.plans[id].prices);

  getLocale.mockReturnValue('zh');

  for (const id of planIds) {
    const plan = config.price.plans[id];
    expect(plan.name).toBe(m[`pricing_plans_${id}_name`]());
    expect(plan.description).toBe(m[`pricing_plans_${id}_description`]());
    expect(plan.features).toEqual(
      getMessageList(m[`pricing_plans_${id}_features`]())
    );
    expect(plan.limits).toEqual(
      getMessageList(m[`pricing_plans_${id}_limits`]())
    );
  }
  expect(planIds.map((id) => config.price.plans[id].name)).not.toEqual(
    englishNames
  );
  expect(planIds.map((id) => config.price.plans[id].prices)).toEqual(prices);
});
