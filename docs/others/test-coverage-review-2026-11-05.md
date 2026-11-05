# Automated test coverage review — 2026-11-05

## Current result

All three payment providers have a complete passing hosted sandbox run.
The final `pnpm check` and built-production-Worker reruns both passed.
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

## Cleanup and retained evidence

The temporary Creem and Waffo webhook endpoints were removed in each runner's
cleanup path. A final read-only provider listing found none of the eight
recorded temporary endpoint IDs; Waffo's listing included test-mode endpoints,
and Creem's original developer endpoint remained present. No Cloudflared
process targeting the test ports remained. The final decline-only run opened
no public tunnel and created no webhook endpoint.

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
