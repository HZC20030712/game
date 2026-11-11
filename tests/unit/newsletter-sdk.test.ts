import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/env/server', () => ({
  serverEnv: {
    RESEND_API_KEY: 're_contract_test',
    BEEHIIV_API_KEY: 'beehiiv_contract_test',
    BEEHIIV_PUBLICATION_ID: 'pub_contract_test',
  },
}));

import { BeehiivNewsletterProvider } from '@/newsletter/provider/beehiiv';
import { ResendNewsletterProvider } from '@/newsletter/provider/resend';

const email = 'reader+tag@example.test';
const fetcher = vi.fn<typeof fetch>();
const resendContact = `https://api.resend.com/contacts/${email}`;
const beehiivSubscriptions =
  'https://api.beehiiv.com/v2/publications/pub_contract_test/subscriptions';
const beehiivLookup = `${beehiivSubscriptions}/by_email/${encodeURIComponent(email)}`;

beforeEach(() => {
  // Real SDKs serialize and parse HTTP. No request can escape this interceptor.
  fetcher.mockReset().mockRejectedValue(new Error('Unexpected HTTP request'));
  vi.stubGlobal('fetch', fetcher);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function expectRequest(
  index: number,
  url: string,
  method: string,
  token: string,
  body?: unknown
) {
  const [input, init] = fetcher.mock.calls[index];
  const request = new Request(input, init);
  expect(request.url).toBe(url);
  expect(request.method).toBe(method);
  expect(request.headers.get('authorization')).toBe(`Bearer ${token}`);
  if (body === undefined) {
    expect(await request.text()).toBe('');
  } else {
    expect(request.headers.get('content-type')).toContain('application/json');
    expect(await request.json()).toEqual(body);
  }
}

describe('Resend newsletter through the installed SDK', () => {
  it('creates a subscribed contact without a preliminary lookup', async () => {
    fetcher.mockResolvedValueOnce(Response.json({ id: 'contact-test' }));
    await expect(
      new ResendNewsletterProvider().subscribe({ email })
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
    await expectRequest(
      0,
      'https://api.resend.com/contacts',
      'POST',
      're_contract_test',
      {
        email,
        unsubscribed: false,
      }
    );
  });

  it('reactivates an existing contact through the update endpoint', async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json(
          { name: 'validation_error', message: 'Contact exists' },
          { status: 409 }
        )
      )
      .mockResolvedValueOnce(Response.json({ id: 'contact-test' }));
    await expect(
      new ResendNewsletterProvider().subscribe({ email })
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expectRequest(1, resendContact, 'PATCH', 're_contract_test', {
      unsubscribed: false,
    });
  });

  it('reports failure when both creation and update are rejected', async () => {
    fetcher.mockImplementation(async () =>
      Response.json(
        { name: 'validation_error', message: 'Rejected' },
        { status: 422 }
      )
    );
    await expect(
      new ResendNewsletterProvider().subscribe({ email })
    ).resolves.toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('unsubscribes by email using the SDK wire field', async () => {
    fetcher.mockResolvedValueOnce(Response.json({ id: 'contact-test' }));
    await expect(
      new ResendNewsletterProvider().unsubscribe({ email })
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
    await expectRequest(0, resendContact, 'PATCH', 're_contract_test', {
      unsubscribed: true,
    });
  });

  it.each([
    true,
    false,
  ])('maps unsubscribed=%s from the SDK response', async (unsubscribed) => {
    fetcher.mockResolvedValueOnce(
      Response.json({ id: 'contact-test', email, unsubscribed })
    );
    await expect(
      new ResendNewsletterProvider().checkSubscribeStatus({ email })
    ).resolves.toBe(!unsubscribed);
    expect(fetcher).toHaveBeenCalledOnce();
    await expectRequest(0, resendContact, 'GET', 're_contract_test');
  });

  it.each([
    401, 404, 429, 500,
  ])('does not report subscribed after HTTP %s', async (status) => {
    fetcher.mockResolvedValueOnce(
      Response.json(
        { name: 'application_error', message: 'Unavailable' },
        { status }
      )
    );
    await expect(
      new ResendNewsletterProvider().checkSubscribeStatus({ email })
    ).resolves.toBe(false);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('reports unsubscribe rejection instead of success', async () => {
    fetcher.mockResolvedValueOnce(
      Response.json(
        { name: 'validation_error', message: 'Rejected' },
        { status: 422 }
      )
    );
    await expect(
      new ResendNewsletterProvider().unsubscribe({ email })
    ).resolves.toBe(false);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

describe('Beehiiv newsletter through the installed SDK', () => {
  it('creates a subscription after a real SDK 404 response', async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json({ errors: [{ message: 'Not found' }] }, { status: 404 })
      )
      .mockResolvedValueOnce(
        Response.json(
          { data: { id: 'sub_test', status: 'active' } },
          { status: 201 }
        )
      );
    await expect(
      new BeehiivNewsletterProvider().subscribe({ email })
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expectRequest(0, beehiivLookup, 'GET', 'beehiiv_contract_test');
    await expectRequest(
      1,
      beehiivSubscriptions,
      'POST',
      'beehiiv_contract_test',
      {
        email,
        reactivate_existing: true,
        send_welcome_email: false,
      }
    );
  });

  it('does not mutate an already active subscription', async () => {
    fetcher.mockResolvedValueOnce(
      Response.json({ data: { id: 'sub_test', status: 'active' } })
    );
    await expect(
      new BeehiivNewsletterProvider().subscribe({ email })
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
    await expectRequest(0, beehiivLookup, 'GET', 'beehiiv_contract_test');
  });

  it('reactivates an inactive subscription and accepts empty bulk-status success', async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json({ data: { id: 'sub_test', status: 'inactive' } })
      )
      .mockResolvedValueOnce(
        Response.json({ data: { id: 'sub_test', status: 'inactive' } })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(
      new BeehiivNewsletterProvider().subscribe({ email })
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await expectRequest(
      1,
      `${beehiivSubscriptions}/sub_test`,
      'PATCH',
      'beehiiv_contract_test',
      {}
    );
    await expectRequest(
      2,
      beehiivSubscriptions,
      'PATCH',
      'beehiiv_contract_test',
      {
        subscription_ids: ['sub_test'],
        new_status: 'active',
      }
    );
  });

  it('unsubscribes the resolved ID through bulk actions', async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json({ data: { id: 'sub_test', status: 'active' } })
      )
      .mockResolvedValueOnce(Response.json({ data: { id: 'bulk_test' } }));
    await expect(
      new BeehiivNewsletterProvider().unsubscribe({ email })
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expectRequest(
      1,
      `${beehiivSubscriptions}/bulk_actions`,
      'PATCH',
      'beehiiv_contract_test',
      {
        subscriptions: [{ subscription_id: 'sub_test', unsubscribe: true }],
      }
    );
  });

  it('treats a missing contact as already unsubscribed without mutation', async () => {
    fetcher.mockResolvedValueOnce(
      Response.json({ errors: [{ message: 'Not found' }] }, { status: 404 })
    );
    await expect(
      new BeehiivNewsletterProvider().unsubscribe({ email })
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([
    'active',
    'inactive',
    'pending',
  ])('maps subscription status %s from the SDK envelope', async (status) => {
    fetcher.mockResolvedValueOnce(
      Response.json({ data: { id: 'sub_test', status } })
    );
    await expect(
      new BeehiivNewsletterProvider().checkSubscribeStatus({ email })
    ).resolves.toBe(status === 'active');
    expect(fetcher).toHaveBeenCalledOnce();
    await expectRequest(0, beehiivLookup, 'GET', 'beehiiv_contract_test');
  });

  it.each([
    'subscribe',
    'unsubscribe',
  ] as const)('reports a rejected %s mutation', async (operation) => {
    fetcher
      .mockResolvedValueOnce(
        Response.json({ data: { id: 'sub_test', status: 'inactive' } })
      )
      .mockResolvedValueOnce(
        Response.json({ errors: [{ message: 'Rejected' }] }, { status: 400 })
      );
    await expect(
      new BeehiivNewsletterProvider()[operation]({ email })
    ).resolves.toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  for (const operation of [
    'subscribe',
    'unsubscribe',
    'checkSubscribeStatus',
  ] as const) {
    it.each([
      401, 429, 500,
    ])(`${operation} fails without mutation when lookup returns HTTP %s`, async (status) => {
      // Exercise the SDK's real retries without waiting through backoff.
      vi.useFakeTimers();
      fetcher.mockImplementation(async () =>
        Response.json({ errors: [{ message: 'Unavailable' }] }, { status })
      );
      const result = new BeehiivNewsletterProvider()[operation]({ email });
      await vi.runAllTimersAsync();
      await expect(result).resolves.toBe(false);
      expect(fetcher).toHaveBeenCalled();
      for (let index = 0; index < fetcher.mock.calls.length; index++) {
        await expectRequest(
          index,
          beehiivLookup,
          'GET',
          'beehiiv_contract_test'
        );
      }
    });

    it(`${operation} fails without mutation when lookup loses its connection`, async () => {
      fetcher.mockRejectedValue(new TypeError('Connection closed'));
      await expect(
        new BeehiivNewsletterProvider()[operation]({ email })
      ).resolves.toBe(false);
      expect(fetcher).toHaveBeenCalledOnce();
      await expectRequest(0, beehiivLookup, 'GET', 'beehiiv_contract_test');
    });
  }

  it('reports a 404 contact as not subscribed', async () => {
    fetcher.mockResolvedValueOnce(
      Response.json({ errors: [{ message: 'Not found' }] }, { status: 404 })
    );
    await expect(
      new BeehiivNewsletterProvider().checkSubscribeStatus({ email })
    ).resolves.toBe(false);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
