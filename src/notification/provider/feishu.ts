import { NOTIFICATION_TIMEOUT_MS } from '@/notification/constants';
import { logOperationalEvent } from '@/lib/observability';
import { serverEnv } from '@/env/server';
import type {
  NotificationProvider,
  SendPaymentNotificationParams,
} from '../types';

/**
 * Send a message to Feishu via webhook.
 */
async function sendMessage(
  webhookUrl: string,
  body: Record<string, unknown>
): Promise<void> {
  const response = await fetch(webhookUrl, {
    method: 'POST',
    signal: AbortSignal.timeout(NOTIFICATION_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Feishu webhook returned HTTP ${response.status}`);
  }
  const result = (await response.json()) as {
    code?: number;
    StatusCode?: number;
  } | null;
  // Feishu can reject a message with HTTP 200; older bots use StatusCode.
  const code = result?.code ?? result?.StatusCode;
  if (code !== 0) {
    throw new Error(
      `Feishu webhook rejected the message (code: ${code ?? 'missing'})`
    );
  }
}

export class FeishuProvider implements NotificationProvider {
  private webhookUrl: string;

  constructor() {
    const webhookUrl = serverEnv.FEISHU_WEBHOOK_URL;
    if (!webhookUrl) throw new Error('FEISHU_WEBHOOK_URL is required.');
    this.webhookUrl = webhookUrl;
  }

  getProviderName(): string {
    return 'feishu';
  }

  async sendPaymentNotification(
    params: SendPaymentNotificationParams
  ): Promise<void> {
    const { sessionId, customerId, userName, amount } = params;
    try {
      await sendMessage(this.webhookUrl, {
        msg_type: 'text',
        content: {
          text: `🎉 New Purchase\nUsername: ${userName}\nAmount: $${amount.toFixed(2)}\nCustomer ID: ${customerId}\nSession ID: ${sessionId}`,
        },
      });
      logOperationalEvent.log(
        `Successfully sent Feishu notification for user ${userName}`
      );
    } catch (error) {
      logOperationalEvent.error('Failed to send Feishu notification:', error);
    }
  }
}
