import {
  type CashierLanguage,
  verifyWebhook,
  WaffoPancake,
  WaffoPancakeError,
  type WebhookEvent,
  type WebhookEventData,
  WebhookEventType,
} from '@waffo/pancake-ts';
import { and, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db';
import { payment } from '@/db/app.schema';
import { findPlanByPlanId, findPriceInPlan } from '@/lib/price-plan';
import { sendPaymentNotification } from '@/notification';
import {
  InvalidWebhookSignatureError,
  isUniqueConstraintError,
} from '@/payment/errors';
import type {
  CheckoutResult,
  CreateCheckoutParams,
  CreatePortalParams,
  PaymentProvider,
  PaymentStatus,
  PlanInterval,
  PortalResult,
} from '../types';
import { PaymentScenes, PaymentTypes, PlanIntervals } from '../types';
import { logOperationalEvent } from '@/lib/observability';
import { WAFFO_SUBSCRIPTION_QUERY } from '@/payment/waffo-query';

const WAFFO_CUSTOMER_PORTAL_URL =
  'https://pancake.waffo.ai/consumer/portal/login';

type WaffoEvent = WebhookEvent<WebhookEventData>;

/** Application locale → Waffo hosted checkout language. */
const WAFFO_LANGUAGES: Record<string, CashierLanguage> = {
  en: 'en',
  zh: 'zh-Hans',
};

// The installed SDK documents this GraphQL shape separately from REST types.
const subscriptionSnapshotSchema = z.object({
  id: z.string().min(1),
  status: z.enum([
    'active',
    'trialing',
    'canceling',
    'past_due',
    'canceled',
    'expired',
    'closed',
  ]),
  changeOriginOrderId: z.string().min(1).nullish(),
  supersededByOrderId: z.string().min(1).nullish(),
  merchantProvidedBuyerIdentity: z.string().min(1).nullish(),
  orderMerchantExternalId: z.string().min(1).nullish(),
  billingPeriod: z.enum(['monthly', 'yearly']),
  currentPeriodStart: z.string().nullable(),
  currentPeriodEnd: z.string().nullable(),
  subscriptionProduct: z.object({ id: z.string().min(1) }),
  payments: z.array(
    z.object({
      refundStatus: z.enum(['none', 'pending', 'failed', 'refunded']),
    })
  ),
});

/**
 * Waffo Pancake payment provider for fixed-price template plans.
 */
export class WaffoProvider implements PaymentProvider {
  /** Waffo has no per-merchant customer records; the portal is a shared URL. */
  readonly requiresCustomerId = false;

  /** Waffo redirects buyers to its own confirmation page after payment. */
  readonly hostsPostCheckoutPage = true;

  private client: WaffoPancake;

  constructor() {
    const merchantId = process.env.WAFFO_MERCHANT_ID;
    const privateKey = process.env.WAFFO_PRIVATE_KEY;
    if (!merchantId) {
      throw new Error('WAFFO_MERCHANT_ID environment variable is not set');
    }
    if (!privateKey) {
      throw new Error('WAFFO_PRIVATE_KEY environment variable is not set');
    }
    this.client = new WaffoPancake({ merchantId, privateKey });
  }

  getProviderName(): string {
    return 'waffo';
  }

  async createCheckout(params: CreateCheckoutParams): Promise<CheckoutResult> {
    const plan = findPlanByPlanId(params.planId);
    if (!plan) throw new Error(`Plan with ID ${params.planId} not found`);
    const price = findPriceInPlan(params.planId, params.priceId);
    if (!price) {
      throw new Error(
        `Price ID ${params.priceId} not found in plan ${params.planId}`
      );
    }

    // Waffo exposes two checkout entry points:
    //   - `client.checkout.createSession(...)` — anonymous buyer flow.
    //   - `client.checkout.authenticated.create(...)` — signed-in buyer
    //     flow. Internally issues a JWT via `client.auth.issueSessionToken()`
    //     keyed by `buyerIdentity` and appends it to the checkout URL as a
    //     `#token=...` fragment. Waffo can then attribute the order to a
    //     specific merchant-side user and surface their history in the
    //     consumer portal.
    // We always run inside `authApiMiddleware` (see src/api/payment.ts), so
    // every checkout has a known userId and we prefer the authenticated
    // variant to preserve buyer attribution end-to-end.
    try {
      const metadata = {
        ...params.metadata,
        planId: params.planId,
        priceId: params.priceId,
      };
      const language = this.mapLocaleToWaffoLanguage(params.locale);
      // Only enable the trial when the local price plan actually declares
      // one. Waffo also honors the product-level trial setting when unset,
      // so omit the flag if we have no explicit signal from our side.
      const withTrial =
        typeof price.trialPeriodDays === 'number' && price.trialPeriodDays > 0
          ? true
          : undefined;
      const darkMode =
        params.theme === 'dark'
          ? true
          : params.theme === 'light'
            ? false
            : undefined;
      const result = await this.client.checkout.authenticated.create({
        // Merchant-stable buyer identifier baked into the JWT. Prefer userId
        // (stable across email changes) and fall back to email only if the
        // caller failed to attach it — email-based identity would create a
        // "new" Waffo buyer when the user updates their address.
        buyerIdentity: params.metadata?.userId ?? params.customerEmail,
        buyerEmail: params.customerEmail,
        currency: price.currency,
        metadata,
        // Order-scoped identifier inherited by the order, its payments and its
        // refunds — it must be unique per checkout, not per customer.
        orderMerchantExternalId:
          params.metadata?.paymentReference ?? crypto.randomUUID(),
        productId: params.priceId,
        successUrl: params.successUrl,
        ...(language ? { language } : {}),
        ...(withTrial !== undefined ? { withTrial } : {}),
        ...(darkMode !== undefined ? { darkMode } : {}),
      });

      return {
        id: result.sessionId,
        url: result.checkoutUrl,
      };
    } catch (error) {
      this.logError('create checkout', error);
      throw new Error('Failed to create Waffo checkout session');
    }
  }

  async createCustomerPortal(
    _params: CreatePortalParams
  ): Promise<PortalResult> {
    return { url: WAFFO_CUSTOMER_PORTAL_URL };
  }

  async handleWebhookEvent(payload: string, signature: string): Promise<void> {
    try {
      const expectedMode = this.getExpectedMode();
      // Verify against the environment we expect to be running in. Passing
      // an explicit `environment` avoids letting the SDK guess based on
      // headers. Waffo retries reuse the original signature timestamp, so the
      // 45-minute past-facing window matches the SDK retry schedule. Future
      // timestamps retain the SDK's stricter one-minute default.
      let event: WaffoEvent;
      try {
        event = verifyWebhook<WebhookEventData>(payload, signature, {
          environment: expectedMode,
          toleranceMs: 2_700_000,
        });
      } catch (error) {
        // Surface verification failures (bad signature, malformed header,
        // stale timestamp) as a typed error so the route can answer 400
        // instead of acknowledging a forged request with 200.
        this.logError('webhook signature verification', error);
        throw new InvalidWebhookSignatureError('Waffo');
      }
      if (event.mode !== expectedMode) {
        logOperationalEvent.warn(
          `Skipping Waffo ${event.mode} event in ${expectedMode} runtime: ${event.eventType}`
        );
        return;
      }
      switch (event.eventType) {
        case WebhookEventType.OrderCompleted:
          await this.createOneTimePayment(event);
          break;
        case WebhookEventType.SubscriptionActivated:
          await this.createSubscriptionPayment(event);
          break;
        case WebhookEventType.SubscriptionPaymentSucceeded:
          // Pure payment event: it deliberately carries no subscription
          // status or period. Lifecycle state is handled by activated,
          // renewed and recovered instead.
          break;
        case WebhookEventType.SubscriptionRenewed:
        case WebhookEventType.SubscriptionRecovered:
        case WebhookEventType.SubscriptionCanceling:
        case WebhookEventType.SubscriptionUncanceled:
        case WebhookEventType.SubscriptionPastDue:
          await this.updateSubscription(event);
          break;
        case WebhookEventType.SubscriptionPlanChanged:
          await this.changeSubscription(event);
          break;
        case WebhookEventType.SubscriptionCanceled:
          await this.cancelSubscription(event);
          break;
        case WebhookEventType.RefundSucceeded:
          await this.revokeRefundedPayment(event);
          break;
        case WebhookEventType.RefundFailed:
          logOperationalEvent.warn('Waffo refund failed:', event.eventId);
          break;
        default:
          logOperationalEvent.warn(
            `Unhandled Waffo webhook event: ${event.eventType}`
          );
      }
    } catch (error) {
      // Signature failures must reach the route unwrapped so it can answer
      // 400 instead of acknowledging a forged request with 200.
      if (error instanceof InvalidWebhookSignatureError) throw error;
      this.logError('webhook handling', error);
      throw new Error('Failed to handle Waffo webhook event');
    }
  }

  /**
   * Extract the structured fields Waffo attaches to API errors so operators
   * can tell why a call failed without diffing raw stack traces. Non-SDK
   * errors fall back to a plain string so the shape is unchanged.
   */
  private logError(context: string, error: unknown): void {
    if (error instanceof WaffoPancakeError) {
      logOperationalEvent.error(
        `Waffo ${context} error [status=${error.status}]:`,
        error.errors.map((e) => ({
          layer: e.layer,
          message: e.message,
          aiHint: e.aiHint,
        }))
      );
      return;
    }
    logOperationalEvent.error(`Waffo ${context} error:`, error);
  }

  /**
   * Waffo delivers `test` and `prod` events to the same endpoint, so a
   * production Worker must reject sandbox events or test purchases would grant
   * real access. Set WAFFO_DEBUG=true to accept test events in production.
   */
  private getExpectedMode(): 'test' | 'prod' {
    const useTestMode =
      !import.meta.env.PROD || process.env.WAFFO_DEBUG === 'true';
    return useTestMode ? 'test' : 'prod';
  }

  private getUserId(data: WebhookEventData): string | undefined {
    return data.orderMetadata?.userId ?? data.merchantProvidedBuyerIdentity;
  }

  private getPriceId(data: WebhookEventData): string | undefined {
    return data.orderMetadata?.priceId ?? data.productMetadata?.priceId;
  }

  private getPaymentSessionId(data: WebhookEventData): string | null {
    return (
      data.orderMerchantExternalId ??
      data.orderMetadata?.paymentReference ??
      null
    );
  }

  private async createOneTimePayment(event: WaffoEvent): Promise<void> {
    const { data } = event;
    const userId = this.getUserId(data);
    const priceId = this.getPriceId(data);
    if (!userId || !priceId) {
      logOperationalEvent.warn(
        'Waffo one-time event is missing userId or priceId'
      );
      return;
    }
    const now = new Date();
    try {
      await getDb()
        .insert(payment)
        .values({
          id: data.orderId,
          priceId,
          userId,
          customerId: data.merchantProvidedBuyerIdentity ?? userId,
          subscriptionId: null,
          sessionId: this.getPaymentSessionId(data),
          invoiceId: data.paymentId ?? event.eventId,
          type: PaymentTypes.ONE_TIME,
          scene: PaymentScenes.LIFETIME,
          interval: null,
          status: 'completed',
          paid: true,
          periodStart: null,
          periodEnd: null,
          cancelAtPeriodEnd: null,
          trialStart: null,
          trialEnd: null,
          createdAt: now,
          updatedAt: now,
        });
      await sendPaymentNotification({
        sessionId: data.orderId,
        customerId: data.merchantProvidedBuyerIdentity ?? userId,
        userName: data.orderMetadata?.userName ?? data.buyerEmail,
        amount: Number(data.amount),
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        logOperationalEvent.log(
          'Waffo one-time payment already exists, skipping'
        );
        return;
      }
      throw error;
    }
  }

  private async createSubscriptionPayment(event: WaffoEvent): Promise<void> {
    const { data } = event;
    const userId = this.getUserId(data);
    if (!userId) {
      throw new Error('Waffo subscription event is missing userId');
    }
    // An activation can arrive after cancellation or a plan change. Its
    // historical payload must not supply the initial entitlement snapshot.
    const { revoked, ...current } = await this.getSubscription(data.orderId);
    const now = new Date();
    try {
      await getDb()
        .insert(payment)
        .values({
          id: data.orderId,
          ...current,
          userId,
          customerId: data.merchantProvidedBuyerIdentity ?? userId,
          subscriptionId: data.orderId,
          sessionId: this.getPaymentSessionId(data),
          invoiceId: data.paymentId ?? event.eventId,
          type: PaymentTypes.SUBSCRIPTION,
          scene: PaymentScenes.SUBSCRIPTION,
          paid: !revoked,
          trialStart: null,
          trialEnd: null,
          createdAt: now,
          updatedAt: now,
        });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        logOperationalEvent.log(
          'Waffo subscription payment already exists, skipping'
        );
        return;
      }
      throw error;
    }
  }

  private async getSubscriptionSnapshot(orderId: string) {
    const response = await this.client.graphql.query<{
      subscriptionOrder: unknown;
    }>({
      query: WAFFO_SUBSCRIPTION_QUERY,
      variables: { id: orderId },
    });
    if (response.errors?.length) {
      throw new Error(`Waffo subscription query failed: ${orderId}`);
    }
    const current = subscriptionSnapshotSchema.parse(
      response.data?.subscriptionOrder
    );
    if (current.id !== orderId) {
      throw new Error(
        `Waffo subscription query returned another order: ${orderId}`
      );
    }
    return current;
  }

  private async getSubscription(orderId: string) {
    return this.mapSubscriptionSnapshot(
      await this.getSubscriptionSnapshot(orderId)
    );
  }

  private mapSubscriptionSnapshot(
    current: z.infer<typeof subscriptionSnapshotSchema>
  ) {
    const orderId = current.id;
    const status = this.mapSubscriptionStatus(current.status);
    const periodStart = this.parseDate(current.currentPeriodStart);
    const periodEnd = this.parseDate(current.currentPeriodEnd);
    if (
      (current.currentPeriodStart !== null && periodStart === null) ||
      (current.currentPeriodEnd !== null && periodEnd === null) ||
      (status !== 'canceled' && (!periodStart || !periodEnd)) ||
      (periodStart && periodEnd && periodEnd <= periodStart)
    ) {
      throw new Error(`Waffo subscription has invalid periods: ${orderId}`);
    }
    return {
      priceId: current.subscriptionProduct.id,
      interval: this.mapBillingPeriod(current.billingPeriod),
      status,
      periodStart,
      periodEnd,
      cancelAtPeriodEnd: current.status === 'canceling',
      revoked:
        status === 'canceled' ||
        current.payments.some((item) => item.refundStatus === 'refunded'),
    };
  }

  private async changeSubscription(event: WaffoEvent): Promise<void> {
    const db = getDb();
    const orderId = event.data.orderId;
    const [existing] = await db
      .select()
      .from(payment)
      .where(eq(payment.subscriptionId, orderId))
      .limit(1);
    if (existing) {
      await this.updateSubscription(event);
      return;
    }

    // Waffo replaces the order and emits only plan_changed, without an
    // activation/cancellation pair. Verify both ends before moving access.
    const next = await this.getSubscriptionSnapshot(orderId);
    if (!next.changeOriginOrderId) {
      throw new Error(`Waffo plan change is missing its origin: ${orderId}`);
    }
    const origin = await this.getSubscriptionSnapshot(next.changeOriginOrderId);
    const [previous] = await db
      .select()
      .from(payment)
      .where(eq(payment.subscriptionId, origin.id))
      .limit(1);
    if (
      !previous ||
      origin.supersededByOrderId !== next.id ||
      this.mapSubscriptionStatus(origin.status) !== 'canceled' ||
      next.merchantProvidedBuyerIdentity !== previous.userId ||
      origin.merchantProvidedBuyerIdentity !== previous.userId
    ) {
      throw new Error(`Waffo plan change has an invalid origin: ${orderId}`);
    }
    const { revoked, ...current } = this.mapSubscriptionSnapshot(next);
    const now = new Date();
    // D1 batch is transactional: never retire the old entitlement if creating
    // its replacement fails. A replay must not overwrite a refunded new row.
    await db.batch([
      db
        .insert(payment)
        .values({
          id: next.id,
          ...current,
          userId: previous.userId,
          customerId: next.merchantProvidedBuyerIdentity,
          subscriptionId: next.id,
          sessionId:
            next.orderMerchantExternalId ??
            this.getPaymentSessionId(event.data),
          invoiceId: event.data.paymentId ?? event.eventId,
          type: PaymentTypes.SUBSCRIPTION,
          scene: PaymentScenes.SUBSCRIPTION,
          paid: !revoked,
          trialStart: null,
          trialEnd: null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: payment.id }),
      db
        .update(payment)
        .set({
          status: 'canceled',
          paid: false,
          cancelAtPeriodEnd: false,
          updatedAt: sql`max(${payment.updatedAt} + 1, ${Date.now()})`,
        })
        .where(eq(payment.id, previous.id)),
    ]);
    // Re-read after the batch so a concurrent refund or cancellation is
    // reconciled through the same revision checks as other lifecycle events.
    await this.updateSubscription(event);
  }

  private async updateSubscription(event: WaffoEvent): Promise<void> {
    const db = getDb();
    const orderId = event.data.orderId;
    for (let attempt = 0; attempt < 3; attempt++) {
      // Read the local revision BEFORE the remote snapshot. A conflicting
      // write requires both reads again, never a retry of a stale snapshot.
      const [record] = await db
        .select()
        .from(payment)
        .where(eq(payment.subscriptionId, orderId))
        .limit(1);
      if (!record) {
        throw new Error(
          `No payment record found for ${event.eventType}: ${orderId}`
        );
      }
      if (record.status === 'canceled') return;
      const { revoked, ...current } = await this.getSubscription(orderId);
      const result = await db
        .update(payment)
        .set({
          ...current,
          // A refund revokes this order until manually resolved. Ordinary
          // lifecycle events must never turn paid=false back into paid=true.
          paid: record.paid && !revoked,
          updatedAt: new Date(
            Math.max(Date.now(), record.updatedAt.getTime() + 1)
          ),
        })
        .where(
          and(
            eq(payment.id, record.id),
            eq(payment.updatedAt, record.updatedAt)
          )
        )
        .returning({ id: payment.id });
      if (result.length > 0) return;
    }
    throw new Error(`Concurrent Waffo subscription updates: ${orderId}`);
  }

  private async cancelSubscription(event: WaffoEvent): Promise<void> {
    // Waffo canceled/expired/closed orders cannot reactivate under the same ID.
    const result = await getDb()
      .update(payment)
      .set({
        status: 'canceled',
        paid: false,
        cancelAtPeriodEnd: false,
        updatedAt: sql`max(${payment.updatedAt} + 1, ${Date.now()})`,
      })
      .where(eq(payment.subscriptionId, event.data.orderId))
      .returning({ id: payment.id });
    if (result.length === 0) {
      throw new Error(
        `No payment record found for cancellation: ${event.data.orderId}`
      );
    }
  }

  /**
   * Any successful refund (partial or full) revokes access. Waffo's payload has
   * no reliable partial-vs-full marker (SDK exposes only refundStatus /
   * refundReason / refundCreatedAt, and the `amount` field's meaning inside
   * a refund event is not documented). If a partial refund should still
   * grant access, handle it manually in the merchant dashboard.
   */
  private async revokeRefundedPayment(event: WaffoEvent): Promise<void> {
    const { orderId, paymentId } = event.data;
    // Renewals never rewrite invoiceId, so also match the order the refunded
    // payment belongs to.
    const filters = [
      ...(paymentId ? [eq(payment.invoiceId, paymentId)] : []),
      ...(orderId ? [eq(payment.id, orderId)] : []),
    ];
    if (filters.length === 0) {
      logOperationalEvent.warn(
        'Waffo refund event is missing paymentId and orderId'
      );
      return;
    }
    const result = await getDb()
      .update(payment)
      .set({
        paid: false,
        updatedAt: sql`max(${payment.updatedAt} + 1, ${Date.now()})`,
      })
      .where(or(...filters))
      .returning({ id: payment.id });
    if (result.length === 0) {
      throw new Error('No payment record found for Waffo refund');
    }
  }

  /** Application locale → Waffo hosted checkout language. */
  private mapLocaleToWaffoLanguage(
    locale?: string
  ): CashierLanguage | undefined {
    if (!locale) return undefined;
    return WAFFO_LANGUAGES[locale] ?? WAFFO_LANGUAGES[locale.split('-')[0]];
  }

  private parseDate(value: string | null): Date | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private mapBillingPeriod(value?: string): PlanInterval {
    return value === 'yearly' ? PlanIntervals.YEAR : PlanIntervals.MONTH;
  }

  private mapSubscriptionStatus(status: string): PaymentStatus {
    switch (status) {
      case 'past_due':
        return 'past_due';
      // Still active until the current period ends; the pending cancellation
      // is tracked separately through payment.cancelAtPeriodEnd.
      case 'canceling':
        return 'active';
      case 'canceled':
      case 'expired':
      case 'closed':
        return 'canceled';
      case 'active':
        return 'active';
      case 'trialing':
        return 'trialing';
      default:
        throw new Error(`Unknown Waffo subscription status: ${status}`);
    }
  }
}
