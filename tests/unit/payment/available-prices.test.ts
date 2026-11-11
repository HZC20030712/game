import { describe, expect, it, vi } from 'vitest';
import type { PricePlan } from '@/payment/types';

const { plans } = vi.hoisted(() => ({
  plans: {} as Record<string, PricePlan>,
}));
vi.mock('@/config/website', () => ({
  websiteConfig: { payment: { price: { plans } } },
}));
import {
  findPlanByPriceId,
  findPriceInPlan,
  getPriceForPlan,
} from '@/lib/price-plan';

const plan: PricePlan = {
  id: 'pro',
  isFree: false,
  isLifetime: false,
  prices: [
    {
      priceId: 'old-month',
      type: 'subscription',
      interval: 'month',
      amount: 5,
      currency: 'USD',
      disabled: true,
    },
    {
      priceId: 'new-month',
      type: 'subscription',
      interval: 'month',
      amount: 10,
      currency: 'USD',
    },
    {
      priceId: 'old-year',
      type: 'subscription',
      interval: 'year',
      amount: 50,
      currency: 'USD',
      disabled: true,
    },
    {
      priceId: 'old-once',
      type: 'one_time',
      amount: 99,
      currency: 'USD',
      disabled: true,
    },
    { priceId: 'new-once', type: 'one_time', amount: 199, currency: 'USD' },
  ],
};
plans.pro = plan;

describe('prices available for new purchases', () => {
  it('skips a retired price ahead of its replacement', () => {
    expect(getPriceForPlan(plan, 'month', 'subscription')?.priceId).toBe(
      'new-month'
    );
    expect(getPriceForPlan(plan, undefined, 'one_time')?.priceId).toBe(
      'new-once'
    );
  });
  it('has no purchase price for a retired interval or disabled plan', () => {
    expect(getPriceForPlan(plan, 'year', 'subscription')).toBeUndefined();
    expect(
      getPriceForPlan({ ...plan, disabled: true }, 'month')
    ).toBeUndefined();
  });
  it('retains retired prices for existing billing and webhook lookups', () => {
    expect(findPlanByPriceId('old-month')?.id).toBe('pro');
    expect(findPriceInPlan('pro', 'old-month')?.disabled).toBe(true);
  });
});
