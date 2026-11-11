import { createHash, createPrivateKey, sign } from 'node:crypto';

// SDK 0.21 does not expose merchant refund execution. Use Waffo's documented
// signed REST contract without depending on private SDK members.
// https://docs.waffo.ai/api-reference/authentication
export async function createMerchantRefund(body: {
  paymentId: string;
  reason: string;
  requestedAmount: { amount: string; currency: string };
  refundTicketMerchantExternalId: string;
}) {
  const path = '/v1/actions/refund-ticket/create-ticket';
  const merchantId = process.env.WAFFO_MERCHANT_ID!;
  const rawKey = process.env.WAFFO_PRIVATE_KEY!.replace(/\\n/g, '\n').trim();
  const keyType = rawKey.includes('BEGIN RSA PRIVATE KEY')
    ? 'RSA PRIVATE KEY'
    : 'PRIVATE KEY';
  const keyBody = rawKey
    .replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----/g, '')
    .replace(/-----END (?:RSA )?PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const privateKey = createPrivateKey(
    `-----BEGIN ${keyType}-----\n${keyBody.match(/.{1,64}/g)?.join('\n')}\n-----END ${keyType}-----`
  );
  const payload = JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const bodyHash = createHash('sha256').update(payload).digest('base64');
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(`POST\n${path}\n${timestamp}\n${bodyHash}`),
    privateKey
  ).toString('base64');
  const response = await fetch(`https://api.waffo.ai${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Merchant-Id': merchantId,
      'X-Timestamp': timestamp,
      'X-Signature': signature,
      'X-Idempotency-Key': createHash('sha256')
        .update(`${merchantId}${path}${payload}`)
        .digest('hex'),
    },
    body: payload,
    signal: AbortSignal.timeout(30_000),
  });
  const result = (await response.json()) as {
    data?: { ticket: { id: string; status: string } };
    errors?: { message: string }[];
  };
  if (!response.ok || result.errors?.length || !result.data?.ticket) {
    throw new Error(
      `Waffo merchant refund failed (${response.status}): ${result.errors
        ?.map((error) => error.message)
        .join('; ')}`
    );
  }
  return result.data.ticket;
}
