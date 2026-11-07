import { getDb } from '@/db';
import { payment } from '@/db/app.schema';
import { user } from '@/db/auth.schema';
import { sendPaymentNotification } from '@/notification';
import {
  InvalidWebhookSignatureError,
  isUniqueConstraintError,
} from '@/payment/errors';
import { Creem } from 'creem';
import type {
  CheckoutEntity,
  CustomerEntity,
  ProductEntity,
  SubscriptionEntity,
} from 'creem/models/components';
import {
  CheckoutEntity$inboundSchema,
  SubscriptionEntity$inboundSchema,
} from 'creem/models/components';
import { and, eq } from 'drizzle-orm';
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

// ─── Creem Webhook Types ──────────────────────────────────────
// The core SDK does not include webhook types or verification.
// Following the pattern from @creem_io/nextjs, we build normalized
// webhook types from SDK entities. The SDK's Zod inbound schemas
// are used to parse raw snake_case JSON into typed camelCase objects.

/**
 * Subscription entity as it appears in subscription.* webhook events.
 *
 * In webhook payloads, `product` and `customer` are always expanded
 * as full objects (never just ID strings), unlike the SDK's union type.
 */
type WebhookSubscriptionObject = Omit<
  SubscriptionEntity,
  'product' | 'customer'
> & {
  product: ProductEntity;
  customer: CustomerEntity;
  metadata?: Record<string, unknown>;
};

/**
 * Checkout entity as it appears in checkout.completed webhook events.
 *
 * Product and customer are expanded. The nested subscription has
 * product/customer as ID strings (not expanded).
 */
type WebhookCheckoutObject = Omit<
  CheckoutEntity,
  'product' | 'customer' | 'subscription'
> & {
  product: ProductEntity;
  customer: CustomerEntity;
  subscription?: SubscriptionEntity;
};

// ─── Discriminated Union: Webhook Events ─────────────────────

interface CreemCheckoutCompletedEvent {
  id: string;
  eventType: 'checkout.completed';
  created_at: number;
  object: WebhookCheckoutObject;
}

interface CreemSubscriptionEvent<T extends string = string> {
  id: string;
  eventType: T;
  created_at: number;
  object: WebhookSubscriptionObject;
}

// ─── Creem Provider Implementation ───────────────────────────

/**
 * Creem payment provider implementation
 *
 * Uses the official Creem TypeScript SDK (`creem` npm package)
 * for API calls (checkout, billing portal, subscriptions).
 *
 * Webhook payloads are parsed using the SDK's Zod inbound schemas
 * to convert raw snake_case JSON into typed camelCase objects.
 * Signature verification is handled manually (Web Crypto API).
 *
 * Creem API docs: https://docs.creem.io
 */
export class CreemProvider implements PaymentProvider {
  /** Creem hosts its own post-checkout confirmation page. */
  readonly hostsPostCheckoutPage = true;

  private client: Creem;
  private webhookSecret: string;

  constructor() {
    const apiKey = process.env.CREEM_API_KEY;
    if (!apiKey) {
      throw new Error('CREEM_API_KEY environment variable is not set');
    }

    const webhookSecret = process.env.CREEM_WEBHOOK_SECRET;
    if (!webhookSecret) {
      throw new Error('CREEM_WEBHOOK_SECRET environment variable is not set');
    }

    this.webhookSecret = webhookSecret;

    // serverIdx: 0 = production (api.creem.io), 1 = test (test-api.creem.io)
    const isDebug = process.env.CREEM_DEBUG === 'true';
    this.client = new Creem({
      apiKey,
      serverIdx: isDebug ? 1 : 0,
      // The SDK treats even CREEM_DEBUG=false as enabling raw HTTP logs,
      // including API keys. Keep sandbox selection separate from logging.
      debugLogger: { group() {}, groupEnd() {}, log() {} },
    });
  }

  getProviderName(): string {
    return 'creem';
  }

  // ─── Checkout ─────────────────────────────────────────────

  /**
   * Create a Creem checkout session
   *
   * Maps the generic CreateCheckoutParams to Creem's checkout API:
   * - priceId → productId (Creem uses product IDs)
   * - metadata.userId → requestId (for webhook correlation)
   */
  public async createCheckout(
    params: CreateCheckoutParams
  ): Promise<CheckoutResult> {
    const { priceId, customerEmail, successUrl, metadata } = params;
    const paymentReference = metadata?.paymentReference;

    try {
      const checkout: CheckoutEntity = await this.client.checkouts.create({
        productId: priceId,
        successUrl: successUrl ?? '',
        requestId:
          typeof paymentReference === 'string' && paymentReference
            ? paymentReference
            : crypto.randomUUID(),
        metadata: metadata ?? {},
        ...(customerEmail ? { customer: { email: customerEmail } } : {}),
      });

      // Creem's hosted checkout follows the store's default theme unless the
      // session URL carries a theme override (`?theme=dark|light`). The SDK
      // has no theme field, so append the caller's resolved site theme here.
      let url = checkout.checkoutUrl ?? '';
      if (params.theme && url) {
        try {
          const parsedUrl = new URL(url);
          parsedUrl.searchParams.set('theme', params.theme);
          url = parsedUrl.toString();
        } catch {
          // Leave the provider URL untouched if it is not absolute.
        }
      }

      return {
        url,
        id: checkout.id,
      };
    } catch (error) {
      logOperationalEvent.error('Creem create checkout error:', error);
      throw new Error('Failed to create Creem checkout session');
    }
  }

  // ─── Customer Portal ──────────────────────────────────────

  /**
   * Create a Creem customer portal link
   *
   * Creem provides a hosted customer portal where users can
   * manage subscriptions, view invoices, and update billing.
   */
  public async createCustomerPortal(
    params: CreatePortalParams
  ): Promise<PortalResult> {
    const { customerId } = params;

    try {
      const links = await this.client.customers.generateBillingLinks({
        customerId,
      });

      return {
        url: links.customerPortalLink,
      };
    } catch (error) {
      logOperationalEvent.error('Creem create customer portal error:', error);
      throw new Error('Failed to create Creem customer portal');
    }
  }

  // ─── Webhook Handling ─────────────────────────────────────

  /**
   * Handle Creem webhook event
   *
   * Creem webhook events:
   * - checkout.completed: Payment successful (one-time or first subscription)
   * - subscription.active: Subscription becomes active
   * - subscription.paid: Recurring payment successful (renewal)
   * - subscription.update: Subscription updated (plan change, etc.)
   * - subscription.trialing: Trial started
   * - subscription.canceled: Subscription canceled
   * - subscription.scheduled_cancel: Cancellation scheduled at period end
   * - subscription.expired: Subscription expired without payment
   * - subscription.past_due: Payment failed
   * - subscription.unpaid: Payment collection exhausted
   * - subscription.paused: Subscription paused
   *
   * @param payload Raw webhook payload
   * @param signature Webhook signature (creem-signature header)
   */
  public async handleWebhookEvent(
    payload: string,
    signature: string
  ): Promise<void> {
    try {
      // Verify webhook signature (SDK does not include this)
      await this.verifySignature(payload, signature);

      const raw = JSON.parse(payload);
      const eventType: string = raw.eventType;
      logOperationalEvent.log(`handle Creem webhook event, type: ${eventType}`);

      switch (eventType) {
        case 'checkout.completed': {
          const event = this.parseCheckoutEvent(raw);
          await this.onCheckoutCompleted(event);
          break;
        }
        case 'subscription.paid':
        case 'subscription.active':
        case 'subscription.update':
        case 'subscription.canceled':
        case 'subscription.scheduled_cancel':
        case 'subscription.expired':
        case 'subscription.past_due':
        case 'subscription.unpaid':
        case 'subscription.trialing':
        case 'subscription.paused': {
          await this.syncSubscription(this.parseSubscriptionEvent(raw));
          break;
        }
        default:
          logOperationalEvent.warn(
            `Unhandled Creem webhook event: ${eventType}`
          );
      }
    } catch (error) {
      // Signature failures must reach the route unwrapped so it can answer
      // 400 instead of acknowledging a forged request with 200.
      if (error instanceof InvalidWebhookSignatureError) throw error;
      logOperationalEvent.error('Creem webhook handling error:', error);
      throw new Error('Failed to handle Creem webhook event');
    }
  }

  // ─── Webhook Parsing ──────────────────────────────────────

  /**
   * Parse a checkout.completed webhook event using SDK's Zod schema.
   *
   * Converts raw snake_case JSON → typed camelCase CheckoutEntity.
   */
  private parseCheckoutEvent(
    raw: Record<string, unknown>
  ): CreemCheckoutCompletedEvent {
    const parsed = CheckoutEntity$inboundSchema.parse(raw.object);
    return {
      id: raw.id as string,
      eventType: 'checkout.completed',
      created_at: raw.created_at as number,
      object: parsed as WebhookCheckoutObject,
    };
  }

  /**
   * Parse a subscription.* webhook event using SDK's Zod schema.
   *
   * Converts raw snake_case JSON → typed camelCase SubscriptionEntity.
   */
  private parseSubscriptionEvent<T extends string>(
    raw: Record<string, unknown>
  ): CreemSubscriptionEvent<T> {
    const parsed = SubscriptionEntity$inboundSchema.parse(raw.object);
    return {
      id: raw.id as string,
      eventType: raw.eventType as T,
      created_at: raw.created_at as number,
      object: parsed as WebhookSubscriptionObject,
    };
  }

  /**
   * Verify Creem webhook signature using HMAC-SHA256
   *
   * Uses Web Crypto API for Cloudflare Workers compatibility.
   */
  private async verifySignature(
    payload: string,
    signature: string
  ): Promise<void> {
    if (!signature) {
      throw new InvalidWebhookSignatureError('Creem');
    }

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(this.webhookSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );

    const signatureBuffer = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(payload)
    );

    const computed = Array.from(new Uint8Array(signatureBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    if (computed !== signature) {
      throw new InvalidWebhookSignatureError('Creem');
    }
  }

  // ─── Event Handlers ───────────────────────────────────────

  /**
   * Handle checkout.completed event
   *
   * This fires for both one-time payments and first subscription payments.
   * Creates a payment record and updates user's customerId.
   */
  private async onCheckoutCompleted(
    event: CreemCheckoutCompletedEvent
  ): Promise<void> {
    logOperationalEvent.log('>> Handle Creem checkout completed:', event.id);

    const { object } = event;
    const isOneTime = object.product.billingType !== 'recurring';
    const userId = this.extractCheckoutUserId(object);

    if (!userId) {
      logOperationalEvent.error('<< No userId found in Creem checkout event');
      return;
    }

    // Update user's customerId
    if (object.customer) {
      await this.updateUserCustomerId(object.customer.id, userId);
    }

    if (isOneTime) {
      await this.createOneTimePaymentRecord(event, userId);
    } else {
      await this.createSubscriptionPaymentRecord(event, userId);
    }

    logOperationalEvent.log('<< Handle Creem checkout completed success');
  }

  /**
   * Webhooks trigger a current-state read rather than replaying old snapshots.
   * Read local revisions before the API call and compare-and-swap every row so
   * a slower delivery cannot overwrite a newer reconciliation. Conflicts and
   * missing checkout rows throw, retaining the provider's delivery retry.
   */
  private async syncSubscription(event: CreemSubscriptionEvent): Promise<void> {
    const db = getDb();
    const records = await db
      .select({
        id: payment.id,
        status: payment.status,
        paid: payment.paid,
        updatedAt: payment.updatedAt,
      })
      .from(payment)
      .where(eq(payment.subscriptionId, event.object.id));
    if (records.length === 0) {
      throw new Error(
        `No payment record found for ${event.eventType}: ${event.object.id}`
      );
    }
    const pending = records.filter((record) => record.status !== 'canceled');
    if (pending.length === 0) return;

    const current = await this.client.subscriptions.get(event.object.id);
    if (current.id !== event.object.id) {
      throw new Error('Creem subscription query returned a different ID');
    }
    const product =
      typeof current.product === 'string'
        ? await this.client.products.get(current.product)
        : current.product;
    const productId =
      typeof current.product === 'string'
        ? current.product
        : current.product.id;
    if (!product.id || product.id !== productId) {
      throw new Error('Creem subscription product could not be resolved');
    }
    const scheduledCancel = current.status === 'scheduled_cancel';
    const status: PaymentStatus =
      current.status === 'scheduled_cancel' ? 'active' : current.status;
    const trialing = status === 'trialing';
    for (const record of pending) {
      const result = await db
        .update(payment)
        .set({
          status,
          priceId: product.id,
          interval: this.mapBillingPeriodToInterval(product.billingPeriod),
          // Active/trialing subscriptions are authoritative entitlement evidence.
          // Restrictive states retain payment history without granting access.
          paid: status === 'active' || trialing ? true : record.paid,
          periodStart: current.currentPeriodStartDate ?? null,
          periodEnd: current.currentPeriodEndDate ?? null,
          trialStart: trialing
            ? (current.currentPeriodStartDate ?? null)
            : null,
          trialEnd: trialing ? (current.currentPeriodEndDate ?? null) : null,
          cancelAtPeriodEnd: scheduledCancel,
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
      if (result.length === 0) {
        throw new Error(
          `Concurrent Creem subscription update: ${event.object.id}`
        );
      }
    }
  }

  // ─── Record Creation ──────────────────────────────────────

  /**
   * Create a one-time payment record (lifetime plan)
   * Called from checkout.completed for billing_type !== 'recurring'
   */
  private async createOneTimePaymentRecord(
    event: CreemCheckoutCompletedEvent,
    userId: string
  ): Promise<void> {
    logOperationalEvent.log('>> Create Creem one-time payment record');

    const { object } = event;
    const currentDate = new Date();

    try {
      const db = getDb();
      await db.insert(payment).values({
        id: crypto.randomUUID(),
        priceId: object.product.id,
        userId: userId,
        customerId: object.customer?.id ?? '',
        subscriptionId: null,
        sessionId: this.getCheckoutPaymentReference(event),
        invoiceId: event.id,
        type: PaymentTypes.ONE_TIME,
        scene: PaymentScenes.LIFETIME,
        interval: null,
        status: 'completed' as PaymentStatus,
        paid: true,
        periodStart: null,
        periodEnd: null,
        cancelAtPeriodEnd: null,
        trialStart: null,
        trialEnd: null,
        createdAt: currentDate,
        updatedAt: currentDate,
      });

      // Send notification for lifetime purchase
      const amount = object.product.price ? object.product.price / 100 : 0;
      await sendPaymentNotification({
        sessionId: event.id,
        customerId: object.customer?.id ?? '',
        userName:
          (object.metadata?.userName as string) ??
          object.customer?.name ??
          'Customer',
        amount,
      });

      logOperationalEvent.log(
        '<< Created Creem one-time payment record success'
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        logOperationalEvent.log(
          '<< One-time payment record already exists, skipping'
        );
        return;
      }
      throw error;
    }
  }

  /**
   * Create a subscription payment record from checkout.completed event
   */
  private async createSubscriptionPaymentRecord(
    event: CreemCheckoutCompletedEvent,
    userId: string,
    statusOverride?: PaymentStatus
  ): Promise<void> {
    logOperationalEvent.log(
      '>> Create Creem subscription payment record (checkout)'
    );

    const { object } = event;
    const currentDate = new Date();
    const sub = object.subscription;
    const subscriptionId = sub?.id ?? null;
    const periodStart = sub?.currentPeriodStartDate ?? null;
    const periodEnd = sub?.currentPeriodEndDate ?? null;
    const interval = this.mapBillingPeriodToInterval(
      object.product.billingPeriod
    );
    const isTrialing = statusOverride === 'trialing';

    try {
      const db = getDb();
      await db.insert(payment).values({
        id: crypto.randomUUID(),
        priceId: object.product.id,
        userId: userId,
        customerId: object.customer?.id ?? '',
        subscriptionId: subscriptionId ?? null,
        sessionId: this.getCheckoutPaymentReference(event),
        invoiceId: event.id,
        type: PaymentTypes.SUBSCRIPTION,
        scene: PaymentScenes.SUBSCRIPTION,
        interval: interval,
        status: statusOverride ?? ('active' as PaymentStatus),
        paid: true,
        periodStart: periodStart ?? null,
        periodEnd: periodEnd ?? null,
        cancelAtPeriodEnd: false,
        // Creem has no separate trial fields; during trialing the period dates ARE the trial dates
        trialStart: isTrialing ? (periodStart ?? null) : null,
        trialEnd: isTrialing ? (periodEnd ?? null) : null,
        createdAt: currentDate,
        updatedAt: currentDate,
      });

      logOperationalEvent.log(
        '<< Created Creem subscription payment record success'
      );
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        logOperationalEvent.log(
          '<< Subscription payment record already exists, skipping'
        );
        return;
      }
      throw error;
    }
  }

  // ─── Helpers ──────────────────────────────────────────────

  /**
   * Extract userId from checkout webhook object.
   *
   * userId is stored in metadata.userId (set during checkout creation).
   * Note: requestId is a per-checkout dedup key (UUID), not a user identifier.
   */
  private extractCheckoutUserId(
    object: WebhookCheckoutObject
  ): string | undefined {
    return (object.metadata?.userId as string) || undefined;
  }

  /**
   * Resolve the order-scoped reference generated before hosted checkout.
   * Older or externally-created checkouts fall back to the Creem event ID.
   */
  private getCheckoutPaymentReference(
    event: CreemCheckoutCompletedEvent
  ): string {
    const paymentReference = event.object.metadata?.paymentReference;
    return typeof paymentReference === 'string' && paymentReference
      ? paymentReference
      : event.id;
  }

  /**
   * Map Creem billing_period to PlanInterval
   *
   * Creem periods: 'every-month', 'every-three-months', 'every-six-months', 'every-year', 'once'
   * Our intervals: 'month', 'year'
   */
  private mapBillingPeriodToInterval(billingPeriod?: string): PlanInterval {
    switch (billingPeriod) {
      case 'every-year':
        return PlanIntervals.YEAR;
      default:
        return PlanIntervals.MONTH;
    }
  }

  /**
   * Update user record with Creem customer ID
   */
  private async updateUserCustomerId(
    customerId: string,
    userId: string
  ): Promise<void> {
    try {
      const db = getDb();
      await db
        .update(user)
        .set({
          customerId: customerId,
          updatedAt: new Date(),
        })
        .where(eq(user.id, userId));
      logOperationalEvent.log('Updated user with Creem customer ID');
    } catch (error) {
      logOperationalEvent.error(
        'Update user with Creem customer ID error:',
        error
      );
      throw error;
    }
  }
}
