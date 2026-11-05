import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/env/server', () => ({
  serverEnv: {
    RESEND_API_KEY: 're_contract_test',
    CLOUDFLARE_ACCOUNT_ID: 'account-test',
    CLOUDFLARE_API_TOKEN: 'cf_contract_test',
  },
}));
vi.mock('@/config/website', () => ({
  websiteConfig: { mail: { fromEmail: 'Example <sender@example.test>' } },
}));

import { CloudflareProvider } from '@/mail/provider/cloudflare';
import { ResendProvider } from '@/mail/provider/resend';

const fetcher = vi.fn<typeof fetch>();
const raw = {
  to: 'recipient@example.test',
  subject: 'Contract test',
  html: '<p>Hello &amp; goodbye</p>',
  text: 'Hello & goodbye',
};

beforeEach(() => {
  // Nothing forwards to native fetch: unexpected calls fail locally as well.
  fetcher.mockReset().mockRejectedValue(new Error('Unexpected HTTP request'));
  vi.stubGlobal('fetch', fetcher);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => vi.unstubAllGlobals());

const providers = [
  {
    name: 'Resend SDK',
    create: () => new ResendProvider(),
    endpoint: 'https://api.resend.com/emails',
    token: 're_contract_test',
    accepted: () => Response.json({ id: 'message-test' }),
  },
  {
    name: 'Cloudflare REST',
    create: () => new CloudflareProvider(),
    endpoint:
      'https://api.cloudflare.com/client/v4/accounts/account-test/email/sending/send',
    token: 'cf_contract_test',
    accepted: () =>
      Response.json({ success: true, result: { delivered: ['message-test'] } }),
  },
];

for (const fixture of providers) {
  describe(fixture.name, () => {
    it('sends the wire payload and returns the provider message ID', async () => {
      fetcher.mockResolvedValueOnce(fixture.accepted());
      await expect(fixture.create().sendRawEmail(raw)).resolves.toEqual({
        success: true,
        messageId: 'message-test',
      });
      expect(fetcher).toHaveBeenCalledOnce();
      const [input, init] = fetcher.mock.calls[0];
      const request = new Request(input, init);
      expect(request.url).toBe(fixture.endpoint);
      expect(request.method).toBe('POST');
      expect(request.headers.get('authorization')).toBe(
        `Bearer ${fixture.token}`
      );
      expect(request.headers.get('content-type')).toContain('application/json');
      expect(await request.json()).toEqual({
        ...raw,
        from: 'Example <sender@example.test>',
      });
    });

    it('renders a real template before sending through the provider', async () => {
      fetcher.mockResolvedValueOnce(fixture.accepted());
      const url = 'https://example.test/verify?token=abc&next=%2Fsettings';
      await expect(
        fixture.create().sendTemplate({
          to: raw.to,
          template: 'verifyEmail',
          context: { name: 'A <B>', url },
        })
      ).resolves.toMatchObject({ success: true });
      expect(fetcher).toHaveBeenCalledOnce();
      const [input, init] = fetcher.mock.calls[0];
      const body = (await new Request(input, init).json()) as {
        html: string;
        text: string;
        subject: string;
      };
      expect(body.subject).toBe('Verify your email');
      expect(body.html).toContain(`href="${url.replaceAll('&', '&amp;')}"`);
      expect(body.html).toContain('A &lt;B&gt;');
      expect(body.text).toContain('A <B>');
    });

    it('returns failure on network rejection', async () => {
      fetcher.mockRejectedValueOnce(new TypeError('Connection closed'));
      await expect(fixture.create().sendRawEmail(raw)).resolves.toMatchObject({
        success: false,
      });
      expect(fetcher).toHaveBeenCalledOnce();
    });

    it('returns failure for a non-JSON server error', async () => {
      fetcher.mockResolvedValueOnce(
        new Response('upstream failed', { status: 502 })
      );
      await expect(fixture.create().sendRawEmail(raw)).resolves.toMatchObject({
        success: false,
      });
      expect(fetcher).toHaveBeenCalledOnce();
    });
  });
}

describe('provider rejection envelopes', () => {
  it.each([
    401, 422, 429, 500,
  ])('handles Resend HTTP %s through the installed SDK', async (status) => {
    fetcher.mockResolvedValueOnce(
      Response.json(
        { name: 'validation_error', message: 'Request rejected' },
        { status }
      )
    );
    await expect(new ResendProvider().sendRawEmail(raw)).resolves.toMatchObject(
      {
        success: false,
        error: { message: 'Request rejected' },
      }
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([
    200, 400, 401, 429, 500,
  ])('handles Cloudflare application failure with HTTP %s', async (status) => {
    fetcher.mockResolvedValueOnce(
      Response.json(
        {
          success: false,
          errors: [{ code: 1001, message: 'Request rejected' }],
        },
        { status }
      )
    );
    await expect(new CloudflareProvider().sendRawEmail(raw)).resolves.toEqual({
      success: false,
      error: '1001: Request rejected',
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([
    '{}',
    'null',
    'not JSON',
  ])('rejects malformed Cloudflare responses (%s)', async (body) => {
    fetcher.mockResolvedValueOnce(new Response(body));
    await expect(
      new CloudflareProvider().sendRawEmail(raw)
    ).resolves.toMatchObject({
      success: false,
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
