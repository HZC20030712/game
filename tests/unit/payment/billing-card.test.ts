import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ useCurrentPlan: vi.fn() }));
vi.mock('@/hooks/use-payment', () => ({
  useCurrentPlan: mocks.useCurrentPlan,
}));
vi.mock('@/auth/client', () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: 'user_a' } }, isPending: false }),
  },
}));
vi.mock('@/lib/price-plan', () => ({ getPricePlans: () => ({}) }));
vi.mock('@/components/pricing/customer-portal-button', () => ({
  CustomerPortalButton: ({ children }: { children: ReactNode }) =>
    createElement(
      'button',
      { type: 'button', 'data-testid': 'customer-portal-button' },
      children
    ),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) =>
    createElement('a', { ...props, href: to }, children),
}));

import { BillingCard } from '@/components/settings/billing/billing-card';

describe('billing management without a configured free plan', () => {
  test.each([
    'active',
    'trialing',
    'past_due',
    'unpaid',
  ])('%s remains manageable without paid entitlement', (status) => {
    mocks.useCurrentPlan.mockReturnValue({
      data: {
        currentPlan: null,
        subscription: null,
        billingSubscription: {
          id: 'payment_a',
          status,
          priceId: 'price_pro',
          currentPeriodEnd: new Date(0),
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const html = renderToStaticMarkup(createElement(BillingCard));
    expect(html).toContain('data-testid="customer-portal-button"');
    expect(html).not.toContain('data-testid="billing-upgrade-plan"');
  });

  test('offers an upgrade when there is no subscription to manage', () => {
    mocks.useCurrentPlan.mockReturnValue({
      data: {
        currentPlan: null,
        subscription: null,
        billingSubscription: null,
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const html = renderToStaticMarkup(createElement(BillingCard));
    expect(html).toContain('data-testid="billing-upgrade-plan"');
    expect(html).not.toContain('data-testid="customer-portal-button"');
  });
});
