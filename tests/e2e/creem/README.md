# Creem Test Mode payment testing

This directory contains the real Creem Test Mode browser flow in
`creem-sandbox.spec.ts`. It covers monthly and yearly subscriptions, the
Lifetime checkout, declined payments, webhook-backed D1 payment state, and
scheduled subscription cancellation.

This workflow uses an HTTPS tunnel for the local webhook route. Configure the
Creem Test Mode endpoint through the public webhook management API below;
Dashboard configuration is an alternative.

## Manual local testing

The steps below use the normal local Worker on port `3000`. Do not mix Creem
Test Mode credentials or product IDs with production values.

### 1. Configure the local environment

Put the following values in the git-ignored `.env.local` file:

```dotenv
VITE_BASE_URL=http://localhost:3000
VITE_PAYMENT_PROVIDER=creem

CREEM_DEBUG=true
CREEM_API_KEY=...
CREEM_WEBHOOK_SECRET=...
VITE_CREEM_PRODUCT_PRO_MONTHLY=prod_...
VITE_CREEM_PRODUCT_PRO_YEARLY=prod_...
VITE_CREEM_PRODUCT_LIFETIME=prod_...
```

The product IDs must be Creem Test Mode products. `CREEM_WEBHOOK_SECRET` is
the signing secret for the Test Mode webhook endpoint configured below. If the
local D1 database has not been initialized, apply migrations:

```bash
pnpm db:migrate:local
```

### 2. Start the local Worker and a temporary HTTPS tunnel

Start the application:

```bash
pnpm dev
```

In a second terminal, use an isolated Cloudflared configuration if the machine
already has a Cloudflared setup:

```bash
cloudflared --config /dev/null tunnel \
  --url http://localhost:3000 \
  --no-autoupdate \
  --protocol quic
```

Copy the `https://....trycloudflare.com` URL printed by Cloudflared. The
`--config /dev/null` option prevents the command from reading an existing
`~/.cloudflared/config.yml`. Keep the tunnel running while testing.

### 3. Configure the Creem Test Mode webhook through the API

Prefer the public API when setting up local payment testing. A Dashboard login
is not required when the configured API key has `webhooks:read` and
`webhooks:write` access. Use `https://test-api.creem.io` with the existing
`CREEM_API_KEY`; authenticate with the `x-api-key` header. Do not use the
production API for this workflow.

1. `GET /v1/webhooks` lists endpoints in `items`, with `pagination`. Follow
   pagination when necessary. Identify the existing local-test endpoint; do
   not repoint unrelated endpoints.
2. `GET /v1/webhooks/{id}/secret` retrieves its signing secret. Compare it to
   the locally loaded `CREEM_WEBHOOK_SECRET` without printing either value.
   If the endpoint is ambiguous or the secrets differ, resolve that before
   changing it.
3. `PATCH /v1/webhooks/{id}` with only `{ "url": "<tunnel>/api/webhooks/creem" }`
   updates the destination while retaining the existing signing secret, event
   subscriptions and status. Do not delete and recreate the endpoint merely
   because a temporary tunnel URL changed.
4. Retrieve the endpoint and secret again. Verify Test Mode, the new URL,
   enabled status, the original event subscriptions and unchanged secret.

The installed `creem` SDK version 1.4.4 does not expose webhook management.
Use direct REST requests (for example, Node `fetch`) rather than requiring a
dependency upgrade or a manual Dashboard visit. Load credentials with Vite's
`loadEnv('development', process.cwd(), '')` for manual testing, or `e2e` for
the isolated suite. Keep keys and signing secrets out of shell arguments and
logs; never print raw API responses containing a `secret` field.

If no suitable endpoint exists, `POST /v1/webhooks` can create one. Store its
returned secret in the git-ignored local environment file and restart the
Worker. The Dashboard remains a fallback if the API key lacks the required
permissions; request missing credentials through secure input, not chat.

The endpoint URL is:

```text
https://xxxx.trycloudflare.com/api/webhooks/creem
```

For a new endpoint, subscribe to the events handled by this project:

- `checkout.completed`
- `subscription.active`
- `subscription.paid`
- `subscription.update`
- `subscription.scheduled_cancel`
- `subscription.canceled`
- `subscription.expired`
- `subscription.past_due`
- `subscription.unpaid`
- `subscription.trialing`
- `subscription.paused`

The local route expects the raw request body and the `creem-signature` header.
If the temporary tunnel URL changes, repeat the API update above. A request
signed locally with the configured secret can check tunnel reachability and
signature verification, but does not prove Creem delivered a payment event;
complete Checkout and verify the real callback and D1 state separately.

Verified on 2026-11-11: the existing Test Mode endpoint was updated through
REST, its original signing secret and subscriptions were retained, and the
signed request through the public tunnel returned HTTP 200. Temporary URLs,
account-specific endpoint IDs and secret values are intentionally not recorded
here.

Official references: [webhook management](https://docs.creem.io/code/webhooks),
[list endpoints](https://docs.creem.io/api-reference/endpoint/list-webhooks),
[update endpoint](https://docs.creem.io/api-reference/endpoint/update-webhook),
and [retrieve signing secret](https://docs.creem.io/api-reference/endpoint/get-webhook-secret).

### 4. Complete a hosted checkout

Open `http://localhost:3000/pricing`, register or sign in with a test account,
and choose a Creem product. Use these hosted-checkout test values:

| Field | Value |
|---|---|
| Cardholder name | The test user's name |
| Country | United States |
| Address | 123 Market Street |
| State | California |
| City | San Francisco |
| Postal code | 94105 |
| Successful card | `4242 4242 4242 4242` |
| Declined card | `4000 0000 0000 0002` |
| Expiry | Any future date, such as `12/30` |
| CVC | `123` |

For a successful payment, verify that:

1. Creem returns the browser through
   `/settings/payment?request_id=...`; the same reference is stored in the
   resulting D1 payment row before the page redirects to Billing.
2. The Worker receives `POST /api/webhooks/creem` with HTTP 200.
3. Billing shows the active monthly/yearly Pro plan or Lifetime access.
4. The local D1 payment row eventually contains the expected Creem product
   ID. Webhook delivery is asynchronous, so wait before retrying.

For the declined-card case, verify that the hosted checkout fails and no paid
payment row is created locally. Repeat successful checkout with the yearly
selector and with the Lifetime product.

### 5. Test scheduled cancellation

After completing a subscription, use the supported Creem cancellation flow or
the Creem Test Mode API to schedule cancellation. Confirm that the
`subscription.scheduled_cancel` webhook sets `cancelAtPeriodEnd=true` in D1
while the subscription remains active.

## Automated sandbox test

`pnpm e2e:creem` starts the isolated local Worker and D1 state automatically
through `playwright.creem.config.ts`. It does not start Cloudflared and does
not register the Creem webhook automatically. The default E2E port
is `3021`.

Put the required sandbox variables in the git-ignored `.env.e2e` file or
export them in the shell:

```dotenv
VITE_BASE_URL=http://localhost:3021
VITE_PAYMENT_PROVIDER=creem
CREEM_DEBUG=true
CREEM_API_KEY=...
CREEM_WEBHOOK_SECRET=...
VITE_CREEM_PRODUCT_PRO_MONTHLY=prod_...
VITE_CREEM_PRODUCT_PRO_YEARLY=prod_...
VITE_CREEM_PRODUCT_LIFETIME=prod_...
```

Before running the paid flow, expose port `3021` and configure the corresponding
`/api/webhooks/creem` URL through the Test Mode API described above:

```bash
cloudflared --config /dev/null tunnel \
  --url http://localhost:3021 \
  --no-autoupdate \
  --protocol quic
```

Then run the suite:

```bash
pnpm e2e:creem
```

The runner creates a separate `.cloudflare/e2e-creem-state` D1 state directory,
applies migrations, starts Vite in `e2e` mode, and runs the monthly, yearly,
Lifetime, declined-card, and scheduled-cancellation scenarios. To run a
subset:

```bash
pnpm e2e:creem -- --grep "monthly subscription"
```

Use `CREEM_E2E_PORT` to select another isolated port; the tunnel URL and
registered webhook must target that same port.

The declined-card test requires the real checkout confirmation response to
contain `success: false` and `PAYMENT_DECLINED`, then checks that no paid D1 row
exists. The SDK clients explicitly suppress raw HTTP debug logs because the
SDK interprets any nonempty `CREEM_DEBUG` value as enabling credential-bearing
request logs, including the string `false`.

## Subscription cleanup

Sandbox subscriptions left active keep renewing and send merchant
notifications every period. After every test, including failed ones, the
suite cancels the test buyer's live subscriptions with Creem's immediate mode,
including ones the scheduled-cancellation test left in `scheduled_cancel`. It
also sweeps all `e2e-creem-*` buyers before and after the run.

Cleanup looks subscriptions up at the provider by buyer email, so it also
works when a test failed before its webhook arrived. It then queries again and
fails the test if any subscription is still live. Only test-mode buyers matching
`e2e-*@example.test` are ever touched.

To cancel leftovers without running a suite (for example, after an
interrupted run), use the shared command. It skips providers without
credentials:

```bash
pnpm e2e:payment-cleanup -- --dry-run   # list what would be canceled
pnpm e2e:payment-cleanup
```

## Troubleshooting

If hosted navigation fails with `ERR_CONNECTION_CLOSED` or times out while
an independent request succeeds, a system proxy can be the cause. Opt into a
direct connection for the test browser:

```bash
CREEM_E2E_DIRECT_NETWORK=true pnpm e2e:creem
```

This adds Chromium's `--no-proxy-server` option for this suite only. The default
keeps the browser's normal network routing; no system proxy settings change.

- The checkout uses the wrong product: verify `CREEM_DEBUG=true`,
  `VITE_PAYMENT_PROVIDER=creem`, and that the product IDs are from Creem Test
  Mode.
- Webhook signature verification fails: copy the secret from the current Creem
  Test Mode endpoint into `CREEM_WEBHOOK_SECRET` and restart the Worker.
- The automated runner cannot find credentials: ensure the required values are
  in `.env.e2e` or the shell environment.
- The browser succeeds but Billing does not update: keep the tunnel running,
  inspect Creem webhook delivery, and wait for asynchronous D1 processing.
- The webhook route returns 404: set `VITE_PAYMENT_PROVIDER=creem` and restart
  the local Worker.

Never commit `.env.local`, `.env.e2e`, Creem API keys, or webhook secrets.

## Worker environment isolation

The payment runner uses the shared `scripts/run-payment-e2e.ts` helper and
`vite.payment-e2e.config.ts`. Only the selected provider's credentials are
injected into the local Worker; the developer's `.dev.vars` is excluded.
Stripe uses the webhook secret returned by its listener. Temporary Worker
configuration is removed when Playwright exits, including failure or interruption.
Run the suite through `pnpm e2e:creem` rather than launching its
Playwright config directly.
