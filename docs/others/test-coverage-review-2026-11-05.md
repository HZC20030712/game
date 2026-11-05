# Automated test coverage review — 2026-11-05

## Current result

The expanded Waffo sandbox suite passed all seven tests in one complete run
(13.7 minutes), including full merchant refund → real callback → local access
revocation, and immediate monthly → yearly → monthly plan replacement. The
refund case took 10.2 minutes and the plan-change case took 1.3 minutes. The
runner exited successfully and its final record contains no failed tests.

Real testing exposed and fixed replacement-subscription reconciliation
(`fc60cf56`). The sandbox journeys were added in `3ef296af`, followed by cashier
compatibility (`05d03b3c`), the correct refund entitlement assertion (`6ee25bb1`),
and bounded read-only connection-timeout retries (`102cfdc3`). No dependency
versions were changed. The payment result does not make the separate local and
production browser checks below green.

The follow-up `pnpm check` passed lint, all 813 unit tests, the production build
and types. Its local browser run finished with 86 passed and one failed:
`private-query-cache.spec.ts` timed out closing the new account's API-key secret
dialog after a cross-tab sign-in. The click target detached during navigation.
That failure is outside the Waffo files changed here, but this full run is not
green. The same case passed unchanged in a focused rerun (3.8 seconds); that
single pass does not resolve the timing failure or replace a green full run.
Locale parity (816 keys) and Knip also passed.

The built-Worker rerun finished with one passed and one failed, and the failure
repeated with tracing enabled. Pricing interaction, credential login, profile
save and reload assertions completed, but the browser-health assertion caught
`ERR_CONNECTION_CLOSED` loading `https://client.crisp.chat/l.js`. The failing
resource is the external chat script. The error was not suppressed, no unrelated
application code was changed, and this production run is not recorded as green.

## Baseline result before the Waffo lifecycle follow-up

All three payment providers passed their then-existing hosted sandbox suites.
The baseline `pnpm check` and built-production-Worker reruns both passed.
The two Waffo lifecycle cases added afterward are not included in these counts;
their final verification and diagnostic history are recorded below.
No dependency versions were changed, and nothing was pushed or deployed.

| Check | Observed result |
| --- | --- |
| Full Vitest suite | 55 files, 807 tests passed |
| Full local Playwright suite | 87 tests passed |
| Built production Worker suite | 2 tests passed |
| Biome | Passed |
| TypeScript | Passed |
| Locale key parity | Passed, 816 keys |
| Knip | Passed |
| Waffo live GraphQL query and enum contract | 1 test passed |
| Stripe hosted sandbox | All 7 tests passed in one complete run (4.7 minutes) |
| Creem hosted sandbox | All 5 tests passed in one complete run (2.6 minutes); strengthened decline assertion passed in a later focused run |
| Waffo hosted sandbox | All 5 tests passed in one complete run (2.3 minutes) |

Final local and built-Worker verification follows the Waffo trial-state fix and
the Creem SDK logging fix. Code and generated modules stay stable while each
browser suite executes.

## Defects exposed by the added tests

| Defect | Regression evidence | Fix commit |
| --- | --- | --- |
| API keys remained valid after their owner was deleted | Actual Better Auth API-key plugin and SQLite, including self/admin deletion, another owner and cleanup failure/retry | `7e5b2ec1` |
| Beehiiv authentication, rate-limit and server failures looked like a missing subscriber | Installed SDK with intercepted HTTP; failures must not report successful unsubscribe or proceed to create a contact | `05a2ffc4` |
| Waffo subscription query used the wrong variable type and refund enum | Authenticated live schema/query check, shared production query, signed-event SQLite reconciliation tests | `919ec797` |
| R2 cursor pagination skipped objects or exceeded the requested page size | Cursor-faithful unit cases and actual local Worker/R2 traversal | `7d5a63ee` |
| Waffo rejected the live `trialing` subscription state | Signed activation/recovery events with SQLite; live schema enum and a real trial Checkout confirmed the state | `b3b26409` |
| Creem SDK logged API keys when the sandbox selector was set, including `false` | Installed SDK with intercepted HTTP and synthetic credentials; both environment values reproduced logging before the fix and stay silent afterward | `b663e9d2` |

The main regression expansion was committed as `18e8dcc0`. Installed Google
JWT verification was added separately in `9af25dd6`.

## Coverage improvements

- Authentication uses real Better Auth, SQLite migrations and the API-key
  plugin. The browser follows a real generated password-reset token, rejects
  token replay and the old password, and accepts the new password. Google
  tests use real RSA signatures and the installed verifier/profile mapper;
  only the certificate HTTP transport is intercepted.
- Authorization exercises actual Worker guest/non-admin API rejection and
  private-file denial for anonymous callers and another authenticated owner.
- Storage and cache exercise local R2/KV bindings, object traversal, streamed
  reads, metadata, deletion, JSON values, prefix invalidation and cleanup.
  Unit tests cover pagination, TTL and fail-open behavior.
- Email renders all five templates with the installed React Email/React DOM
  and locale runtime. Provider tests keep the real Resend SDK and check HTTP
  serialization, response envelopes and failures.
- Newsletter tests keep the installed Resend/Beehiiv SDKs and intercept HTTP.
  AI tests keep the installed TanStack AI/fal adapters and clients, including
  queue polling, errors, JSON/multipart requests and large binary responses.
- Production tests prove hydration, pricing interaction, credential login and
  profile persistence in the built Worker. They also prove the local fixture
  routes are unavailable in production. Public-page tests check the final URL
  so an unintended redirect cannot masquerade as success.
- Payment tests combine signed webhooks, SQLite, replay and concurrency cases
  with provider-hosted sandbox journeys. Waffo's live query test shares the
  exact query used by the production webhook handler.

## Payment verification notes

Stripe's hosted Checkout changed its payment-method controls and enabled Link
information saving by default. The test now selects the visible card accordion,
uses the explicit payment submit target and opts out of optional Link signup.
The declined-card case also requires a provider rejection response; absence of
a local paid row alone is insufficient evidence that a card was declined.

All seven Stripe scenarios passed in a single complete run: monthly → yearly →
monthly Customer Portal changes, yearly purchase, Lifetime purchase, zero-cost
purchase, provider-confirmed decline, scheduled/immediate cancellation and full
refund. The test improvements were committed as `b3ce4401`. One earlier Lifetime
checkout-creation request timed out before reaching the hosted page; its focused
rerun and the subsequent full run passed. Webhook events arriving before local
creation or after fixture cleanup produced retryable 500 responses; the tests
verified the required persisted business states before cleanup.

Creem's five scenarios passed in one complete run: monthly, yearly, Lifetime,
declined card and scheduled cancellation. Earlier hosted navigation attempts
failed with a timeout or `ERR_CONNECTION_CLOSED` while independent HTTP requests
succeeded. The passing run used `CREEM_E2E_DIRECT_NETWORK=true`, which disables
the test browser's system-proxy routing without changing system settings.

The decline test was then strengthened to require the actual confirmation
response `success: false`, `code: PAYMENT_DECLINED`, plus no paid local row. That
updated case passed in a focused live run without a public tunnel; a declined
payment needs no success webhook. The changes were committed as `3a1d4d93`.
The original full run verified webhook-backed state and scheduled cancellation;
its temporary endpoint was removed and the developer endpoint was untouched.

The cancellation run also exposed a test API key in the SDK's raw HTTP debug
output. The application uses `CREEM_DEBUG` for sandbox selection, while the SDK
enables console logging for any nonempty value, including `false`. Production
and sandbox-test clients now explicitly suppress that logger. The regression
uses only synthetic credentials and verifies actual SDK requests in both modes.
This prevents future output; it does not remove existing logs. Rotate the exposed
test key separately; no credential rotation was performed by this review.

The payment module explicitly documents that Creem refunds and disputes do not
automatically revoke access. The suite does not establish automatic refund
revocation; manual handling remains necessary under the current implementation.

Waffo's five-test full run passed: monthly Checkout and real scheduled
cancellation, yearly Checkout, Lifetime Checkout, settled callback state, and the
live GraphQL contract. The test compares local subscription status with the
provider's actual `active` or `trialing` value. It waits for each hosted form
field's asynchronous updates to settle before filling the next field. These
changes were committed as `e4ca8878`; the temporary webhook was removed.

## Waffo refund and plan-change follow-up

Two real sandbox cases were added to `waffo-sandbox.spec.ts`: full merchant
refund with local entitlement revocation, and immediate monthly → yearly →
monthly subscription replacement. Both passed in the final seven-test live
run. The complete plan-change case also passed earlier in a focused live run
(1.4 minutes). The final refund case kept the callback and local fixture alive
until the provider completed the refund and all local assertions passed.

The real plan-change run exposed a production bug: Waffo creates a new order
and emits `subscription.plan_changed`, without the ordinary activation and
cancellation pair. The handler previously rejected the new order because no
local payment row existed. Commit `fc60cf56` verifies the old/new linkage and
buyer, then atomically creates the replacement and retires the old entitlement.
Six signed-event SQLite regressions cover replacement/replay/refund and invalid
origins, ownership, pending state and transaction rollback. All 75 Waffo unit
cases passed; the full unit rerun passed 55 files and 813 cases.

A subsequent live run verified monthly-to-yearly replacement and a single
correct local entitlement. It then failed because Waffo requires an explicit
merchant amount or a trial for an immediate downgrade. The fixture now uses
USD 1.00 for that downgrade and keeps `withTrial=false`. Another run stopped in
the hosted cashier before the upgrade completed. Its browser trace showed
`Failed to execute 'send' on 'WebSocket': Still in CONNECTING state`; the form
was enabled before the payment connection opened. The helper now waits for
that readiness signal for `checkout-sandbox.waffo.com` and also supports
saved-card CVV forms. Waffo additionally serves `cashier-sandbox.waffo.com`,
which does not use that signal. Commit `05d03b3c` handles both variants. The
focused live round-trip then passed, including both replacement relationships,
local product/interval/period checks, and exactly one paid entitlement.

The merchant refund endpoint accepted a real full USD 199.00 Test Mode refund.
The original three-minute wait expired while it was processing. A later
read-only query confirmed provider success:

- Payment: `PAY_3oP40OnZmvcJljEaaRhZZ3`.
- Ticket: `TKT_79wqzzm9SfPeVciMPf1ONA`.
- Submitted: 2026-11-05 11:07:20.940 UTC.
- Executed: 2026-11-05 11:30:05.641 UTC (about 23 minutes later).
- Result: `refundStatus=refunded`, `isFullyRefunded=true`, refunded USD 199.00,
  with a successful refund record.

That earlier provider-only result did not prove the local callback/revocation
journey because its test user and callback had already been removed. A fresh
run kept them alive: ticket `TKT_5cxUuTYzUUgUnL0Irl6WhR` executed at
2026-11-05 14:30:05.425 UTC, and its real callback set the local payment to
`paid=false`. The test then failed an incorrect expectation that the original
order status must become `canceled`. The documented refund contract preserves
the completed purchase status and revokes access through `paid=false`; the
entitlement query requires `paid=true`. Commit `6ee25bb1` corrects that test
expectation while retaining terminal provider success and zero paid-entitlement
assertions. A later run encountered an SDK connection timeout during the long
refund-status poll. Commit `102cfdc3` retries only the observed
`UND_ERR_CONNECT_TIMEOUT` on that read path, with a test annotation and the
original deadline. Refund submission is not retried; API/schema and business
contract failures still fail immediately. The final full run passed with these
corrections, including the zero paid-entitlement check.

The test waits up to 35 minutes for execution, with a 40-minute total budget
and 30-second steady polling, keeping the callback alive through local checks.

An earlier sandbox restart was denied by automatic approval review because it
would expose local port 3043 through a public tunnel and the reviewer did not
accept the summarized prior consent. After the user explicitly renewed that
permission, verification resumed with isolated Test Mode callbacks. The eight
endpoints from the earlier attempt and all five callbacks created after renewed
permission were absent in the final read-only cleanup listing.

## Cleanup and retained evidence

The temporary Creem and Waffo webhook endpoints were removed in each runner's
cleanup path. A final read-only provider listing found none of the 21 recorded
temporary endpoint IDs (18 Waffo and 3 Creem); Waffo's listing included test-mode
endpoints,
and Creem's original developer endpoint remained present. No Cloudflared
process targeting the test ports remained. The final decline-only run opened
no public tunnel and created no webhook endpoint.

The successful Waffo run also logged retryable missing-row webhook errors.
Sandbox fixture cleanup removes local rows while asynchronous provider
deliveries can still arrive. The seven passing journeys verify their own
required persisted outcomes; they do not mean every sandbox webhook delivery
returned HTTP 200. Missing-row retry behavior remains covered by unit tests.

Passing runs and failed diagnostic runs retain local artifacts under ignored
`.output/upgrade-*` directories. Raw historical SDK logs can contain the exposed
test credential; do not publish those logs or artifacts without redaction.
No production payment, remote migration, push or deployment was performed.

## Upgrade decision

Use [Dependency upgrade verification](dependency-upgrade-verification.md) for
the repeatable manual checklist and per-module boundaries. Run the checks after
installing the candidate dependency versions. Shared payment/auth/runtime
upgrades require all three payment sandbox suites, not only mocked webhooks.

Passing tests substantially reduces regression risk within their covered
contracts. It does not prove real mailbox delivery, live Google OAuth, model
availability/quality, deployed permissions, remote migrations or global KV
consistency. Read release notes and migration requirements, and assess
`pnpm audit --prod` separately; no security advisories were remediated by this
test expansion. The maintainer's accepted implementation decisions remain in
force, including manual checks and the demonstration Dashboard.
