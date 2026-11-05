import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  websiteConfig: {
    notification: { enable: true, provider: 'discord' as string | undefined },
    metadata: {
      name: 'Test site',
      images: { logoLight: '/logo.png' },
    },
  },
  serverEnv: {
    DISCORD_WEBHOOK_URL: undefined as string | undefined,
    FEISHU_WEBHOOK_URL: undefined as string | undefined,
  },
  log: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/config/website', () => ({ websiteConfig: mocks.websiteConfig }));
vi.mock('@/env/server', () => ({ serverEnv: mocks.serverEnv }));
vi.mock('@/lib/urls', () => ({ getBaseUrl: () => 'https://example.test' }));
vi.mock('@/lib/observability', () => ({
  logOperationalEvent: { log: mocks.log, error: mocks.error },
}));

const fetchMock = vi.fn<typeof fetch>();
const params = {
  sessionId: 'checkout-1',
  customerId: 'customer-1',
  userName: 'Test User',
  amount: 199,
};

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('fetch', fetchMock);
  mocks.websiteConfig.notification.enable = true;
  mocks.websiteConfig.notification.provider = 'discord';
  mocks.serverEnv.DISCORD_WEBHOOK_URL = 'https://example.test/discord';
  mocks.serverEnv.FEISHU_WEBHOOK_URL = 'https://example.test/feishu';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function send() {
  const { sendPaymentNotification } = await import('@/notification');
  await expect(sendPaymentNotification(params)).resolves.toBeUndefined();
}

function expectDeliveryFailure() {
  expect(mocks.error).toHaveBeenCalledOnce();
  expect(mocks.log).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledOnce();
}

for (const provider of ['discord', 'feishu'] as const) {
  describe(`${provider} payment notifications`, () => {
    beforeEach(() => {
      mocks.websiteConfig.notification.provider = provider;
    });

    it('logs success only after the webhook accepts the message', async () => {
      fetchMock.mockResolvedValue(
        provider === 'discord'
          ? new Response(null, { status: 204 })
          : Response.json({ code: 0, msg: 'success' })
      );

      await send();

      expect(fetchMock).toHaveBeenCalledWith(
        `https://example.test/${provider}`,
        expect.objectContaining({
          method: 'POST',
          signal: expect.any(AbortSignal),
        })
      );
      expect(mocks.log).toHaveBeenCalledOnce();
      expect(mocks.error).not.toHaveBeenCalled();
    });

    it.each([
      400, 429, 500,
    ])('logs HTTP %s as a failure without rejecting or retrying', async (status) => {
      fetchMock.mockResolvedValue(new Response(null, { status }));

      await send();

      expectDeliveryFailure();
      expect(mocks.error.mock.calls[0][1].message).toContain(`HTTP ${status}`);
    });

    it('logs network failures without rejecting or retrying', async () => {
      const error = new TypeError('fetch failed');
      fetchMock.mockRejectedValue(error);

      await send();

      expectDeliveryFailure();
      expect(mocks.error.mock.calls[0][1]).toBe(error);
    });

    it('aborts a stalled request and logs failure without rejecting', async () => {
      // Keep the native abort behavior, but shorten the deadline for the test.
      const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
      const timeout = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation(() => nativeTimeout(1));
      fetchMock.mockImplementation(async (_input, init) => {
        const signal = init?.signal;
        if (!signal) throw new Error('Missing request timeout signal');
        signal.throwIfAborted();
        return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        });
      });

      await send();

      expect(timeout).toHaveBeenCalledWith(10_000);
      expectDeliveryFailure();
      expect(mocks.error.mock.calls[0][1].name).toBe('TimeoutError');
    });

    it('keeps missing webhook configuration from rejecting payment processing', async () => {
      mocks.serverEnv.DISCORD_WEBHOOK_URL = undefined;
      mocks.serverEnv.FEISHU_WEBHOOK_URL = undefined;

      await send();

      expect(fetchMock).not.toHaveBeenCalled();
      expect(mocks.error).toHaveBeenCalledOnce();
      expect(mocks.log).not.toHaveBeenCalled();
    });
  });
}

describe('Feishu response codes', () => {
  beforeEach(() => {
    mocks.websiteConfig.notification.provider = 'feishu';
  });

  it.each([
    { code: 19024 },
    { StatusCode: 19024 },
  ])('treats a rejected HTTP 200 response as failure (%j)', async (body) => {
    fetchMock.mockResolvedValue(Response.json(body));

    await send();

    expectDeliveryFailure();
    expect(mocks.error.mock.calls[0][1].message).toContain('19024');
  });

  it('accepts the legacy success response', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ StatusCode: 0, StatusMessage: 'success' })
    );

    await send();

    expect(mocks.log).toHaveBeenCalledOnce();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it.each([
    'not JSON',
    '{}',
    'null',
  ])('does not report success for an invalid response (%s)', async (body) => {
    fetchMock.mockResolvedValue(new Response(body));

    await send();

    expectDeliveryFailure();
  });
});

it('skips disabled notifications without initializing a provider', async () => {
  mocks.websiteConfig.notification.enable = false;
  mocks.serverEnv.DISCORD_WEBHOOK_URL = undefined;

  await send();

  expect(fetchMock).not.toHaveBeenCalled();
  expect(mocks.log).not.toHaveBeenCalled();
  expect(mocks.error).not.toHaveBeenCalled();
});

it('logs a missing provider setting without rejecting payment processing', async () => {
  mocks.websiteConfig.notification.provider = undefined;

  await send();

  expect(fetchMock).not.toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalledOnce();
  expect(mocks.log).not.toHaveBeenCalled();
});
