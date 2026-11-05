# E2E Test Catalog

This catalog is the acceptance checklist for Playwright E2E coverage. Update it
before or alongside changes to a user journey or behavioral contract, then use
the implemented spec files to lock in the verified behavior. Do not update it
for presentation-only changes.

## Workflow

Use the local feature flow:

```txt
Spec -> Code -> Verify -> Test -> Green
```

1. Spec: add or update the relevant journey in this catalog.
2. Code: implement the feature.
3. Verify: run the app and walk the real UI in a browser.
4. Test: add or update the matching Playwright spec.
5. Green: run the related spec locally; run full E2E before releases or large
   refactors.

## Test Intent

E2E coverage validates functional journeys and outcomes, not presentation
contracts. Use stable `data-testid` values for app-owned controls and durable
attributes for forms, routes, and generated data. Assert navigation, HTTP/API
results, persistence, permissions, and controls required to complete a journey.
Do not assert wording, layout, dimensions, colors, typography, icons, images,
CSS classes, or other visual styling in functional E2E tests.

E2E tests are intentionally local-first. CI should continue to prefer fast
checks such as `pnpm lint` and `pnpm test` unless a separate E2E environment is
explicitly provisioned.

## Test Harness

- Config: `playwright.config.ts`
- Specs: `tests/e2e/specs/`
- Fixtures: `tests/e2e/fixtures/`
- Test-only API: `src/routes/api/e2e/users.ts`
- Local state: `.wrangler/e2e-state/` (recreated for every run)

Playwright starts Vite on the configured `PORT` and points both Wrangler
migrations and the Cloudflare Vite plugin at the same isolated local state.
This keeps E2E data separate from the developer's `.wrangler/state` database.
`pnpm check` runs lint, unit tests (including locale generation), the production
build, type checking, and the local E2E suite.
`pnpm check:production` (also available as `pnpm e2e:production`) separately
builds the app and runs a smaller smoke suite against local Cloudflare Vite preview so production SSR and API output are covered too.
It does not deploy the application or test a live site.

The test-only API is disabled unless Vite is running locally with
`import.meta.env.DEV === true`, `MODE=e2e`, and the request includes the
configured `x-e2e-secret` header. Test accounts must use the
`e2e-*@example.test` email pattern so cleanup stays scoped.

## 1. Public Page Smoke Test

**File:** `specs/public-pages.spec.ts` | **Priority:** P0

Verifies that public routes load in English and Chinese without browser console
errors or page errors.

| # | Test name | Flow |
|---|---|---|
| 1 | Public pages render successfully | Open `/`, `/pricing`, `/blog`, `/blog/getting-started`, `/ai`, `/about`, `/contact`, `/changelog`, `/roadmap`, `/waitlist`, `/cookie`, `/privacy`, `/terms`, `/auth/login`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password` for `en` and `zh`. Verify each returns 2xx, renders a document body, and emits no browser errors. |
| 1a | Localized content indexing | Blog and legal documents use each available translation as canonical and reciprocal hreflang; sitemap lists each available URL. Missing translations are omitted from sitemap/alternates, and explicit unavailable language URLs redirect to a real version while preserving the query. |
| 2 | Home login modal opens | Open `/`, click the navbar login button, verify the login dialog and credential inputs are visible, and assert no browser errors. |
| 3 | Mobile auth actions avoid hydration errors | Open the mobile navigation, verify its login and registration controls are usable, assert that it emits no nested-button hydration error, then verify the login control routes to `/auth/login`. |
| 4 | Health check responds with pong | Call `/api/ping` and verify `{ "message": "pong" }`. |

## 2. Authentication And Protected Routes

**File:** `specs/auth.spec.ts` | **Priority:** P0

Verifies login and route protection with real Better Auth endpoints and seeded
verified users.

| # | Test name | Flow |
|---|---|---|
| 1 | Guests are redirected from dashboard | Open `/dashboard` while signed out, expect redirect to `/auth/login`, and verify the email input is visible. |
| 2 | Verified user can sign in | Create an E2E user, mark it verified, sign in through `/auth/login`, and verify dashboard content. |
| 3 | User can register from UI | Fill `/auth/register`, verify the signup request succeeds, mark the test account verified, sign in through `/auth/login`, and verify navigation to the dashboard. |
| 4 | Short registration password is rejected locally | Fill a seven-character password and verify the browser blocks submission before it requests `/api/auth/sign-up/email`. |
| 5 | Non-admin cannot view admin pages | Sign in as a non-admin user, open `/admin/users`, and expect redirect to `/dashboard`. |
| 6 | Admin can view users dashboard | Sign in as an admin E2E user, open `/admin/users`, verify the users dashboard shows the admin email, then open and close the user's detail drawer. |

### Private query cache isolation

**Files:** `specs/private-query-cache.spec.ts`,
`tests/unit/private-query-cache.test.ts` | **Priority:** P0

- Sign out as A and sign in as B without reloading the document. Files and API
  keys must belong to B, including while B's requests are pending.
- Switch identity from another tab. Hold the receiving tab's session response
  to verify private controls and A's transient API key secret are unavailable
  during revalidation. After B is confirmed, create and dismiss B's one-time
  secret without a document reload and verify B's key list.
- Cancel old private queries on authentication changes; delayed responses must
  not repopulate the removed cache. Public cache entries remain available.
- Retain pagination placeholders only within the same user's query scope.

### Customer Mapping Protection

**File:** `specs/auth-customer-id.spec.ts` | **Priority:** P0

| # | Test name | Flow |
|---|---|---|
| 1 | Registration cannot inject a customer ID | Submit another customer's ID to the real signup endpoint, verify rejection and no persisted account, then register normally with the same email. |
| 2 | Profile updates cannot replace a customer ID | Seed distinct server-owned customer IDs for two users, sign in, attempt to replace the current user's ID through cookie and bearer authentication, and verify both D1 mappings remain unchanged. |
| 3 | Empty values cannot clear a customer ID | Submit null and empty-string customer IDs alongside valid name updates; verify the names persist while the original D1 customer mapping remains intact. |

Normal registration, login, and profile editing remain covered by `auth.spec.ts`
and `settings-profile.spec.ts`. Provider and portal unit tests use mocked payment
services; these journeys do not require a hosted checkout or real customer IDs.

### Account deletion and owned resources

**Files:** `specs/account-deletion.spec.ts`,
`tests/unit/auth/account-deletion.test.ts` | **Priority:** P0

- Request deletion through Security. Verify the account, session, private file,
  and public avatar remain until the email token is explicitly submitted.
- Open the captured email link; GET navigation must not delete anything. Submit
  the final confirmation, then verify both R2 objects are gone and sign-in fails.
- Missing, invalid, expired, reused, or another account's token cannot delete the
  account. Direct GET requests to Better Auth's deletion callback are rejected.
- A signed-out user must sign in to the same account before confirming. Password
  and Google-only accounts both require email verification for deletion.
- Failed mail delivery preserves the account and permits another request. Final
  deletion errors require a new email token; they never display deletion success.
- An open subscription or unresolved checkout prevents account deletion and
  preserves the account and owned files. A canceled subscription must have ended.
- R2 cleanup failure preserves credentials, file ownership and a durable cleanup
  manifest. A retry resumes remaining keys, then deletes the account.
- Admin removal follows the same checks. Better Auth may revoke the target's
  sessions before a failed admin removal, but credentials must remain usable.
- Deletion and new uploads/checkouts are mutually exclusive. A deletion marker
  blocks new mutations, including requests using cached session cookies.
- Cleanup uses database ownership only, never the user-editable image URL.
  Other users' files remain intact. New avatars retain ownership records.

Failure injection and concurrent operations use real Better Auth endpoints and
SQLite in unit tests with mocked R2; no hosted payment or remote bucket is used.

## 3. Protected Page Smoke Test

**File:** `specs/protected-pages.spec.ts` | **Priority:** P0

Verifies authenticated app routes load in English and Chinese without browser
console errors or page errors.

| # | Test name | Flow |
|---|---|---|
| 1 | Protected pages render successfully | Sign in as an admin E2E user, then open `/dashboard`, `/admin/users`, `/settings/profile`, `/settings/security`, `/settings/apikeys`, `/settings/files`, `/settings/billing`, `/settings/payment`, `/settings/notifications` for `en` and `zh`. Verify each returns 2xx, renders a document body, and emits no browser errors. |
| 2 | Collapsed sidebar persists across protected route groups | Collapse the desktop sidebar, navigate from Dashboard to Profile and Security, then return to Dashboard. Verify the sidebar remains collapsed after every route transition. |

### Admin user search

**File:** `specs/admin-users-search.spec.ts` | **Priority:** P1

An admin searches seeded names containing `_`, `%`, and backslashes, then
searches by email. Verify matching users appear and wildcard-like decoys do not.
Verify ordinary case-insensitive substring search still works.

## 4. Profile Settings

### Automatic newsletter subscription after verification

**File:** `tests/unit/auth/newsletter-signup.test.ts` | **Priority:** P1

Use real Better Auth endpoints with an in-memory adapter and mocked newsletter
and email delivery. Email/password registration and resending verification must
not subscribe an unverified address. A valid verification subscribes the user;
an invalid token, replay after successful verification, subsequent login or
profile update must not subscribe again. A new Google user is subscribed only
when the provider reports a verified email; returning Google users are not
resubscribed. Disabled configuration skips auto-subscription, and provider
failure must not prevent account creation or successful email verification.
Local E2E mode continues to skip external newsletter calls.

### Newsletter ownership

**File:** `tests/unit/newsletter-security.test.ts` | **Priority:** P0

Subscription status and unsubscribe require a verified session. Client-supplied
email addresses cannot select another user's subscription; operations and cache
invalidation use the authenticated user's database email.

### MailCheap newsletter provider

**Files:** `tests/unit/newsletter-mailcheap.test.ts`, `tests/unit/newsletter-provider.test.ts`, `tests/unit/newsletter-mailcheap-redirects.test.ts` | **Priority:** P1

Selecting `mailcheap` uses the existing newsletter module for signup, status and
unsubscribe. Requests stay scoped to the configured newsletter; signup supports
re-subscription, only active contacts count as subscribed, and a missing contact
can be unsubscribed successfully. Provider failures return false without exposing
credentials or remote response bodies. Reads may retry once; writes never retry.
Non-JSON error responses retain their HTTP status semantics. Disabled newsletters
and existing providers do not require MailCheap credentials.
Provider API tests use mocks. Redirect tests use a local HTTP server and native
`fetch`: reads follow 301/302/303/307/308; writes preserve their method and body
through 307/308. No test contacts the live provider or establishes mail delivery.

**File:** `specs/settings-profile.spec.ts` | **Priority:** P1

Verifies the signed-in profile update flow.

| # | Test name | Flow |
|---|---|---|
| 1 | User can update display name | Sign in, open `/settings/profile`, change the name, save, reload, and verify persistence. |

## 5. API Key Settings

**File:** `specs/settings-apikeys.spec.ts` | **Priority:** P0

Verifies the Better Auth API key lifecycle through the signed-in UI.

| # | Test name | Flow |
|---|---|---|
| 1 | User can create and delete an API key | Sign in, create a named API key, verify the one-time secret and persisted table row, delete it, and verify the row disappears. |

## 6. Security Settings

**File:** `specs/settings-security.spec.ts` | **Priority:** P0

Verifies credential changes through Better Auth and the real browser session.

| # | Test name | Flow |
|---|---|---|
| 1 | User can change password | Sign in, change the password, sign out, verify the old password is rejected, then sign in with the new password. |

## 7. File Settings

**File:** `specs/settings-files.spec.ts` | **Priority:** P0

Verifies the D1 and R2 file lifecycle through the signed-in UI and same-origin
download endpoint, including TanStack Server Function CSRF protection.

| # | Test name | Flow |
|---|---|---|
| 1 | User can upload, read, and delete a private file | Sign in, upload a text file, verify its table row and authenticated response headers/body, replay the upload request from a cross-site origin and verify a 403 response, delete the file, and verify the row disappears. |

### Upload request size limits

**Files:** `specs/upload-limits.spec.ts`, `tests/unit/request-body.test.ts`

- Reject multipart bodies larger than the configured file limit plus 64 KiB of
  form overhead with HTTP 413 before the upload handler writes to D1 or R2.
- Count actual streamed bytes even when Content-Length is absent or understated;
  cancel reading at the limit. Keep the per-file size check in the R2 provider.
- A normal authenticated upload, download and deletion still succeeds after an
  oversized request is rejected.

### Public file ownership and shared quotas

**Files:** `specs/settings-files-public.spec.ts`, `tests/unit/storage-quota.test.ts`

- Upload an avatar, then return to a previously loaded Files page. Verify the
  new upload is listed, readable without authentication, and deletable by its
  owner. Verify another user's public file cannot be deleted.
- Public avatars and private uploads share each user's file-count and byte
  limits. Reject uploads before contacting R2 when either limit would be
  exceeded. Exact byte limits are allowed, and other users have separate usage.
- Serialize quota checks and uploads so concurrent requests cannot exceed the
  limit. Successful deletion releases capacity; failed deletion retains usage.
- Each quota accepts -1 for unlimited usage independently; the other finite
  limit and zero allowances still apply. Ownership is recorded with both limits off.
- Quota boundary and concurrent-request cases use SQLite and mocked storage
  through the application handlers, without creating hundreds of real objects.

## 8. Production Worker Smoke Test

**File:** `production/production-smoke.spec.ts` | **Priority:** P0

Verifies the built Worker rather than the Vite development server.
The optional external Crisp loader (`https://client.crisp.chat/l.js`) is
fulfilled with an inert script in these local tests. Application resources and
browser errors remain checked. Live chat availability and hosted widget
behavior are outside this smoke suite; production application settings are
unchanged.

| # | Test name | Flow |
|---|---|---|
| 1 | Production Worker serves SSR and API responses | Build the app, start Cloudflare Vite preview, verify representative public route destinations, guest auth redirect and `/api/ping`, and confirm both E2E helpers return 404. |
| 2 | Built client hydrates and persists authenticated changes | Change the pricing interval, sign in with an isolated local D1 credential fixture, save a new display name, reload, and verify the persisted value without browser errors. |

## 9. Router Boundaries

**File:** `specs/router-boundaries.spec.ts` | **Priority:** P0

Verifies TanStack Router error handling at the HTTP and rendered UI boundaries.

| # | Test name | Flow |
|---|---|---|
| 1 | Unknown route renders not found | Open an unknown route, verify HTTP 404 and the root not-found UI. |
| 2 | Loader notFound renders root boundary | Open `/test-404`, verify HTTP 404 and the root not-found UI. |
| 3 | Loader error renders catch boundary | Open `/test-error` and verify the HTTP 500 catch boundary is rendered. |

## External Integration Boundaries

Transactional mail has deterministic captured-link auth journeys, real template
rendering, and installed Resend SDK/Cloudflare Email HTTP contract tests. AI has
browser recovery tests and installed TanStack/fal plus Workers AI HTTP contracts.
Neither establishes real mailbox delivery or paid-model availability/quality.
See [Dependency upgrade verification](../../docs/others/dependency-upgrade-verification.md)
for module coverage, runtime boundaries, and the manual upgrade checklist.

## Stripe Payment Coverage

Stripe payment tests use two layers. Creem has a separate hosted-checkout
sandbox suite below because its webhook forwarding and hosted UI differ from
Stripe.

### Fast webhook layer

**Files:** `tests/unit/payment/stripe-webhook.test.ts`,
`tests/unit/payment/stripe-provider.test.ts`, and
`tests/unit/payment/stripe-webhook-route.test.ts`

Runs inside `pnpm test` with Stripe SDK-generated test signatures. It verifies
invalid signatures, checkout creation for subscription and Lifetime prices,
Customer Portal parameters, subscription and one-time `invoice.paid` handling,
renewal lookup by subscription ID, cancellation/deletion, refund access
revocation, and duplicate payment idempotency without making network requests.
The event-order matrix covers Checkout-first, subscription Invoice-first,
Lifetime Invoice-first, Checkout arriving after reconstruction, and a concurrent
insert conflict. Checkout always creates an unpaid row; only `invoice.paid`
makes the row paid. Invoice-first recovery obtains the original Checkout Session
and persists its `sessionId`, so the payment result page can observe success on
the first delivery without waiting for a Stripe retry.
The HTTP route boundary returns 400 for invalid signatures, 500 for retryable
processing failures, and 200 for successful or safely duplicated deliveries;
it also verifies that later Stripe retries can succeed after temporary D1 or
Stripe API failures.

The provider-independent server boundary is covered by
`tests/unit/payment/payment-security.test.ts`. It rejects external Checkout and
Customer Portal return URLs, normalizes root-relative and same-origin absolute
URLs against the configured application origin, and verifies that a paid
Checkout Session is visible only to its owner while foreign, forged, and
missing Session IDs remain unpaid. Protocol-relative and backslash variants,
subdomains, protocol changes, and non-equivalent ports are rejected. The
payment page reduces an accepted callback to an internal path and falls back to
Billing for an unsafe callback.

### Sandbox E2E layer

**File:** `tests/e2e/stripe/stripe-sandbox.spec.ts`

Run explicitly with `pnpm e2e:stripe`. The runner refuses live keys, starts a
Stripe CLI listener, forwards real sandbox events to the local Worker, and uses
Playwright to complete hosted Checkout with Stripe's success and decline test
cards. Successful flows poll the local E2E API and assert the D1 payment row
instead of relying on rendered Billing text.

| # | Test name | Flow |
|---|---|---|
| 1 | Monthly subscription and portal plan changes | Register and sign in, create a real monthly Checkout Session, complete sandbox Checkout, verify the D1 subscription row and Stripe subscription price, then use Customer Portal to switch monthly → yearly → monthly and verify the Stripe Subscription plus D1 price, interval, and billing period after each change. |
| 2 | Yearly subscription | Register and sign in, select yearly pricing, complete sandbox Checkout, and verify the D1 interval/status and yearly Stripe price. |
| 3 | Lifetime payment | Register and sign in, complete a one-time sandbox Checkout, and verify the paid Lifetime D1 row and Stripe line-item price. |
| 4 | Zero-cost Lifetime payment | Create a temporary one-use 100% promotion code, complete hosted Checkout, verify the Session and Invoice are paid with zero amount and no PaymentIntent, and verify `invoice.paid` creates the paid Lifetime D1 row. The focused command forwards only `invoice.paid` to force reconstruction without Checkout persistence. |
| 5 | Declined card | Submit Stripe's decline test card, verify the actual confirmation API returns `card_declined` with `insufficient_funds`, and verify no paid D1 row exists. |
| 6 | Cancellation and deletion | Cancel at period end, then cancel immediately through the Stripe API and verify both subscription webhook states in D1. |
| 7 | Full refund | Refund the Lifetime PaymentIntent and verify the `charge.refunded` webhook revokes access. |

Renewal lookup and period updates are covered in the fast provider tests with
signed `invoice.paid` events. The sandbox suite does not cover failed
renewals/past-due recovery, time-based Test Clock advancement, or Customer
Portal payment method replacement.

## Creem Payment Coverage

**File:** `tests/e2e/creem/creem-sandbox.spec.ts` | **Priority:** P1

Run the focused suite with `pnpm e2e:creem`. The suite uses Creem Test Mode
products and test cards, then verifies both the hosted browser journey and the
asynchronous webhook-backed D1 payment row.

| # | Test name | Flow |
|---|---|---|
| 1 | Monthly subscription | Register and sign in, complete the Creem hosted monthly checkout, return through the app payment-processing route, and verify Pro + Active plus the monthly product in D1. |
| 2 | Yearly subscription | Select yearly pricing, complete the hosted checkout, and verify Pro + Active plus the yearly product and interval in D1. |
| 3 | Lifetime payment | Complete the hosted one-time checkout and verify Lifetime plus a completed one-time D1 payment row. |
| 4 | Declined card | Submit Creem's declined test card, verify its real confirmation endpoint returns `success: false` and `PAYMENT_DECLINED`, and verify no paid D1 row exists. |
| 5 | Scheduled cancellation | Cancel the created test subscription through Creem's official SDK/API and verify the `subscription.scheduled_cancel` webhook sets `cancelAtPeriodEnd` while the subscription remains active. |

### Prerequisites

`pnpm e2e:creem` starts the local Worker and isolated D1 state automatically.
Before running it, configure the following in Creem Test Mode:

1. Expose `http://localhost:3021` through an HTTPS tunnel. Creem's webhook
   documentation recommends a public HTTPS endpoint for local testing; for
   example, use `cloudflared --config /dev/null tunnel --url
   http://localhost:3021 --no-autoupdate --protocol quic`.
2. Register `<tunnel>/api/webhooks/creem` under the Creem Test Mode Developers
   → Webhooks page, with the events used by the suite:
   `checkout.completed`, `subscription.active`, `subscription.paid`,
   `subscription.scheduled_cancel`, `subscription.canceled`,
   `subscription.expired`, `subscription.past_due`, `subscription.unpaid`,
   `subscription.trialing`, and `subscription.paused`.
3. Set `CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET`, `CREEM_DEBUG=true`, and the
   three `VITE_CREEM_PRODUCT_*` test product IDs.

Creem's test cards accept any future expiry, CVV, and billing details. The
successful card is `4242 4242 4242 4242`; the declined card is
`4000 0000 0000 0002`. Webhook delivery is asynchronous, so the tests wait
for the local E2E API before deleting each test user.

The suite does not cover test-mode renewal time travel, refunds, or interactive
customer portal changes. Those should remain separate because Creem's portal
uses an email magic-link flow and its renewal lifecycle is time-dependent.

## Waffo Payment Coverage

**File:** `tests/e2e/waffo/waffo-sandbox.spec.ts` | **Priority:** P1

Run the focused suite with `pnpm e2e:waffo`. The unit boundary
(`tests/unit/payment/waffo-provider.test.ts`) already runs in `pnpm test` and
covers checkout mapping, order completion, subscription lifecycle changes,
renewal period advancement, and refund handling. The signed-event SQLite suite
(`tests/unit/payment/waffo-reconciliation.test.ts`) verifies current-state queries,
concurrent updates, terminal cancellation, refund revocation, activation replay,
trialing activation/recovery and transition to active, and retry behavior for
missing rows or invalid provider responses. A delayed
renewal or plan-change event must leave Billing on the provider's current plan;
a refunded order must remain without paid access after lifecycle replay. These
concurrency scenarios run at the provider/database boundary; the hosted sandbox
journey below continues to cover checkout and persisted billing outcomes.

The Playwright journey registers and signs in, completes Waffo test checkout
for the monthly, yearly and lifetime products, verifies the corresponding D1
payment and subscription state, schedules cancellation of the monthly test
subscription through the real SDK and verifies the webhook-backed cancellation
flag, and verifies the pure payment event
(`subscription.payment_succeeded`) does not overwrite subscription lifecycle
state or create duplicate rows. Initial subscription status must match the live
provider query: products with a configured trial are `trialing`, while ordinary
subscriptions are `active`. A pending order must not satisfy this journey.

Hosted checkouts return through the payment processing page with an
order-scoped reference (`/settings/payment?checkout_id=...`). The webhook stores
the same reference in `payment.sessionId`, so the page polls only the payment
created by that checkout before navigating to Billing. The specs assert that
route transition and the resulting database state without coupling the flow to
Billing-page copy.

Waffo test mode delivers `subscription.payment_succeeded` alongside the first
payment's `subscription.activated` event. The dedicated state test asserts
that this payment-only event leaves the activated subscription row unchanged
and creates no duplicate payment rows. Actual period advancement is carried
by `subscription.renewed` and covered at the provider boundary.

Additional lifecycle acceptance journeys:

- Complete a real Lifetime payment, issue a merchant-authenticated full refund,
  wait for the provider's executed refund and verify the real webhook revokes
  the local paid entitlement. An accepted refund ticket alone is insufficient.
- Create an active subscription with `withTrial: false`, confirm an immediate
  monthly-to-yearly plan change on Waffo's hosted page, and verify the provider
  closes the old order and activates the replacement. Local billing must follow
  the replacement order, product and period with only one paid entitlement.
  Repeat yearly-to-monthly with explicit immediate timing and a USD 1.00
  merchant change amount; the default downgrade is next-period and cannot
  establish immediate switching in a short test run.

### Prerequisites

`pnpm e2e:waffo` runs `scripts/run-waffo-e2e.ts`, which validates the
required env vars and launches Playwright. Playwright starts the isolated local
Worker, applies D1 migrations, and uses provider-specific local state. Configure
the tunnel and sandbox webhook before running:

1. Reserve port `3018` for the isolated Worker (or set `WAFFO_E2E_PORT`). Do not
   start a second local server on that port. The runner enables E2E mode and
   supplies the sandbox credentials to the Worker automatically.
2. Public tunnel to `http://localhost:3018` via **cloudflared**:

   ```bash
   cloudflared --config /dev/null tunnel \
     --url http://localhost:3018 \
     --no-autoupdate \
     --protocol quic
   ```

   It preserves the `X-Waffo-Signature` header, needs no account, and has no
   2-hour session cap. ngrok works too but requires signup. Do **not** use
   localtunnel — it strips custom headers, so Waffo webhook signature
   verification fails.
3. Waffo dashboard configured with:
   - test-mode products for the monthly / yearly / lifetime plans, with
     their IDs in `VITE_WAFFO_PRODUCT_PRO_MONTHLY`,
     `VITE_WAFFO_PRODUCT_PRO_YEARLY`, and `VITE_WAFFO_PRODUCT_LIFETIME`,
   - an `http` webhook pointing at `<tunnel>/api/webhooks/waffo` for the
     test environment. Register it with
     `pnpm tsx scripts/setup-waffo.ts --store <STORE_ID> --url <tunnel>/api/webhooks/waffo`
     (see `docs/waffo/SKILL.md` → Configuring Webhook URLs).
4. `WAFFO_MERCHANT_ID`, `WAFFO_PRIVATE_KEY` (PEM), and the three
   `VITE_WAFFO_PRODUCT_*` IDs in the shell or an `.env*` file. The runner
   loads env via Vite's `loadEnv('e2e')`; `.dev.vars` alone is **not**
   loaded. If deploying via Cloudflare, run `pnpm cf-typegen` after adding
   credentials.

Optional: override the base URL with
`PLAYWRIGHT_BASE_URL=https://<tunnel>.trycloudflare.com pnpm e2e:waffo` to
walk the tunnel directly instead of localhost.

### Known gaps

The Playwright suite does not yet cover:
- Hosted consumer portal navigation
- Subscription upgrade / downgrade
- Refund revoking access
- Real-time renewal and past-due recovery flows (their webhook contracts are
  unit-covered via `tests/unit/payment/waffo-provider.test.ts`)

## Clef decision demo

At `/ai#decision-model`, select Clef or Clef Flash, load a support-ticket preset or enter a ticket, and submit it. The selected model receives the state and three typed questions; the page displays urgency, team probabilities and severity. Empty input disables submission; provider failures are surfaced and the user can retry. Local UI tests mock the server-function response; live Workers AI verification is separate.

AI model refresh: summaries, taglines and captions use Gemma 4 chat-completion responses; speech uses Aura 2 supported voices and MP3; FLUX.2 image generation uses multipart input. The model picker uses the shared Select controls. Verify real provider output separately from deterministic local tests.

### Authentication mail recovery

- Registration success exposes verification resend; an unverified credential
  login exposes the same recovery control without granting a session.
- Resend uses the existing verification endpoint, remains available after a
  delivery failure, and prevents repeated clicks for 60 seconds after acceptance.
- Local unit integration exercises the installed auth handler with a fake mail
  sender: immediate success, recovery on the third attempt, persistent failure,
  wrong-password boundary, and uniform password-reset responses for unknown users
  and failed delivery. No external mail provider is invoked.

## Web search demo

At `/ai#web-search`, load one of three query presets or enter a query, select Ceramic.ai, Exa or Linkup, and search. Empty input disables submission. Results expose source links and descriptions; changing input/provider clears stale output. Provider failures allow retry. Local UI tests intercept server-function requests; live provider evidence is separate.

## Password reset search and hydration

- In English and Chinese, submit forgot-password, retrieve the captured local
  email, follow the real Better Auth callback, and reset with its generated token.
- Reject token replay, reject the old password, accept the new password, and
  verify the resulting session belongs to the original user.
- The local inbox rejects missing/wrong secrets and non-E2E recipients.

- Open the reset page directly in English and Chinese with a token: the server
  and hydrated client expose the password form without hydration errors.
- Missing token or `error=invalid_token` prevents submitting a new password.
- Submitting a token forwards that token and the new password to Better Auth;
  a rejected token leaves the form available for error recovery.

## Mobile navigation modal

- Opening the mobile navigation moves keyboard focus into the dialog and traps
  Tab/Shift+Tab there. Escape and the close control restore trigger focus.
- Group controls work with Enter/Space without Base UI button warnings.
- Navigation, language changes and switching to desktop close the menu;
  theme and authentication controls remain usable.

## List failure recovery

- Files, API keys and admin users distinguish initial request failure from a
  successful empty list. Retry recovers after the endpoint becomes available.
- HTTP 401 and 403 expose their respective authentication/permission error state.
- A failed background refresh retains previously loaded rows and allows retry;
  user-scoped cache isolation remains intact.

## Validated authentication return destinations

- Protected pages retain their local path and query when redirecting to login;
  client navigation also retains the fragment and locale.
- Login, registration and verification callbacks retain the intended destination.
- External, malformed or authentication-loop destinations fall back safely.
- Signed-in verified users follow a safe destination when visiting login;
  unverified users can access verification recovery without a redirect loop.

## Overdue subscription recovery

- Past-due and unpaid subscriptions remain manageable from billing without
  granting paid entitlement. The original plan and a portal action remain visible.
- Recovery to an active paid subscription restores entitlement; another account
  does not inherit the overdue subscription or its management action.
- Local tests mock the external portal response; provider authorization and
  portal URL handling are covered by dedicated unit tests.

## Admin ban and unban error propagation

- A rejected ban or unban shows an error, leaves the action available, and does
  not invalidate the list or show a success notification.
- Retrying a successful operation persists the new ban state and refreshes the
  list; success feedback occurs only after a successful auth response.

## Response security headers

- Verify HTML and API responses provide `nosniff`, `strict-origin-when-cross-origin`, and same-origin framing protection while preserving their status and body.
- Verify redirects also carry the default security headers.
- Preserve extension CORS headers and preflight behavior when adding the defaults.

## Precompiled content delivery

- Blog lists deliver only the requested locale's page of summaries; detail navigation retrieves the selected article's compiled HTML.
- Blog articles, published changelog releases, and legal pages preserve direct loading, client navigation, locale selection, and existing missing-translation redirects.
- Content responses omit source Markdown and unrelated documents; Markdown parsing runs during content generation rather than route loading.

## Retired payment prices

- Pricing cards select an enabled price for the requested billing interval, even when a retired price precedes it.
- New checkout rejects disabled plans or prices before creating a checkout intent or contacting a payment provider.
- Existing purchases continue to resolve their historical plan and price for billing and webhook processing.

## Subscription event ordering and expiry

- Active subscriptions past a known period end, and trials past a known trial or period end, do not grant paid entitlement. The billing portal remains available.
- A newer valid period restores entitlement; Lifetime and legacy records without end dates retain their existing behavior.
- Creem stale or duplicate lifecycle events do not overwrite newer state. Cancellation is terminal, and events arriving before checkout still retry.

## API keys after account deletion

Self-service and administrator account deletion must remove the deleted user's
API keys. The original key must fail verification through the installed
`@better-auth/api-key` plugin, while another user's key remains valid. If resource
cleanup fails before deletion, the account and key remain usable until a
successful retry. The real Better Auth + SQLite integration cases live in
`tests/unit/auth/account-deletion.test.ts` and run with `pnpm test`.

### Waffo live query contract

The sandbox suite executes the same GraphQL subscription query as the webhook
handler against a valid nonexistent order ID, and checks the live payment-refund
enum. This read-only case does not require a webhook tunnel. It protects the
`String!` order argument and `refunded` status contract that differ from SDK
examples and webhook payloads. Local signed-event tests cover all four query
refund states (`none`, `pending`, `failed`, `refunded`).

## Local service binding contracts

`service-bindings.spec.ts` runs a fixed, secret-protected local Worker scenario:
KV JSON round trips, prefix invalidation without removing unrelated keys, and R2
pagination at two objects per page, object metadata/body reads, deletion and
cleanup. Traversal must return every object exactly once without oversized pages.
The probe accepts no caller-selected keys or operations and uses a unique
`e2e-service-*` namespace. Its route returns 404 outside local E2E mode; the
production Worker suite checks this with the correct secret as well.


## Direct Worker authorization regressions

- Obtain the real admin list server-function request from an authenticated page.
  Replay it as a guest (401) and ordinary user (403); the admin request remains
  successful. A non-admin ban attempt is rejected and the target still signs in.
- Upload a private file and fetch its actual download URL as the owner, a guest,
  and another authenticated user. Only the owner receives the stored content.
  File deletion remains verified after the authorization checks.
- Broad public/protected page smoke checks verify their expected final paths,
  so an unintended redirect to a healthy login/home page cannot pass.

## Service SDK upgrade contracts

`pnpm test` runs the actual installed Resend/Beehiiv clients, React Email renderer,
Paraglide request context, TanStack AI/fal adapter/client, and Better Auth plugins
in the new focused suites. HTTP interception prevents real delivery or AI cost;
it still exercises SDK request serialization, response decoding and errors.
KV/R2 real-binding coverage complements their unit fault-injection tests.
