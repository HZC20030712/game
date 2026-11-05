# Dependency upgrade verification

This is a manual release check. It does not add PR automation or merge gates.
Run it after installing the candidate lockfile, not only on the previous
versions. Passing tests establish the covered contracts below; they cannot prove
that every dependency change or external-service behavior is compatible.

## Required local checks

```bash
pnpm check
```

```bash
pnpm check:production
```

```bash
pnpm locale:check
```

```bash
pnpm knip
```

`pnpm check` includes lint, unit tests, a production build, types, and the full
local Playwright suite. Production Worker tests are separate and must also run:
SSR can succeed while hydration or a production-only dependency export fails.
The production suite exercises pricing interaction, real credential login,
profile persistence, and exclusion of the local-only fixture routes. Its
credential fixture is written only to the isolated local D1 database.

The production suite fulfills only `https://client.crisp.chat/l.js` with an inert
script so optional hosted chat availability cannot fail local Worker checks.
Application resources, console errors and page errors remain checked. Live Crisp
availability and widget behavior are outside this suite; application settings
are unchanged. Both local and production Playwright configurations retain traces
on failure, including runs with no retry. Treat traces as sensitive: they can
contain test credentials and one-time secrets, so redact before sharing.

Keep code and generated files stable while browser suites execute. Concurrent
edits or builds can invalidate the development module graph. Run production
preview after local development suites finish; both default local/production
configs reset `.wrangler/e2e-state`. Payment suites use provider-specific state.
Never point fixture helpers at a deployed application.

## Coverage by module

| Area | Automated evidence | Remaining boundary |
| --- | --- | --- |
| Authentication and sessions | Actual Better Auth with SQLite/migrations; browser signup/login, verification recovery, password change, successful emailed-token password reset, replay rejection, cookie/bearer checks, callback URLs, identity switching and cross-tab signout; installed Google JWT signature, audience, issuer, expiry, nonce and profile mapping with intercepted JWKS transport | Live Google/extension login remains separate |
| Account deletion and API keys | Actual deletion hooks and API-key plugin; self/admin key revocation, other-owner isolation, failure/retry, emailed confirmation, private-file/avatar cleanup, UI key CRUD | External payment cancellation is separate from local account removal |
| Admin and API authorization | Actual Worker guest/non-admin API rejection and forbidden ban requests, role redirects, search, ban/unban and failure recovery | Exhaustive combinations of pagination, sorting and filters are not covered |
| R2 and file management | Real local Worker/R2 uploads, reads, deletion, anonymous/non-owner private-file denial, public avatars, upload quotas; direct R2 page traversal/head/body checks with cleanup | Local binding behavior does not prove deployed IAM, bucket policy or network availability |
| KV | Real local JSON round trip, prefix invalidation, unrelated-key preservation and cleanup; unit TTL, cursor traversal and fail-open cases | Local KV does not model global eventual consistency |
| Email | Five templates through actual React Email/React DOM/Paraglide; en/zh request contexts, English email policy, links and escaping; real Resend SDK HTTP serialization and Cloudflare Email error envelopes; local auth inbox journeys | HTTP is intercepted in unit tests; actual mailbox delivery and workerd email-rendering conditions need a dedicated external/runtime check |
| Newsletter | Actual Resend/Beehiiv SDK operations with intercepted HTTP; MailCheap requests, redirects, response limits; real Better Auth signup integration | Unit success does not prove the configured external publication/list or provider deliverability |
| Notifications | Discord/Feishu status/envelope checks, failures and deadlines | External delivery is not exercised by local suites |
| AI | Actual TanStack AI/fal adapter/client with HTTP interception; queue/result/error contracts; Workers AI JSON/multipart and large binary payloads; browser input/provider/retry flows | No paid model calls; model availability/quality, upstream billing and workerd-specific outbound behavior remain separate |
| Payment | SQLite state, ownership, availability, invoice/refund recovery, signed webhook ordering/replay/concurrency; live sandbox suites below | Mocked webhooks alone do not prove live SDK schema or delivery compatibility |
| Content, routing and locale | Compiled Markdown and scoped data tests; en/zh content navigation/refresh/anchors, canonical/sitemap, 404/500 boundaries and explicit destination checks | Not every interactive locale-switch or missing-translation permutation is covered |
| Configuration and runtime | Enabled-provider validation, missing-binding diagnostics, response headers, local Worker E2E and built-Worker smoke | Deployment secrets, DNS, production bindings and remote migration execution remain environment checks |

Detailed cases live in [the E2E catalog](../../tests/e2e/TEST-CATALOG.md) and
`tests/unit/`. Tests assert functional results, persisted state and protocol
contracts; presentation wording and layout are not acceptance conditions.

## Payment SDK upgrades

Run all three suites when upgrading shared payment/auth/runtime dependencies;
run the affected provider suite for a provider-only upgrade.

```bash
pnpm e2e:stripe
```

```bash
pnpm e2e:creem
```

```bash
pnpm e2e:waffo
```

Use sandbox products and test cards only. The runners isolate Worker credentials
from developer `.dev.vars`. Stripe requires an `sk_test_` key and forwards signed
webhooks with Stripe CLI. Creem and Waffo require a sandbox webhook directed at
the local suite through an approved HTTPS tunnel; credentials alone do not make
that delivery path available. See the provider READMEs under `tests/e2e/`.

- Stripe: monthly/yearly checkout, Customer Portal plan changes, Lifetime,
  zero-cost checkout, declined card, cancellation and full refund.
- Creem: monthly/yearly/Lifetime checkout, provider-confirmed declined card and
  scheduled cancellation. Real SDK transport tests also prevent raw credential
  logging when `CREEM_DEBUG` is `true` or `false`. If a system proxy prevents
  hosted navigation, use the documented `CREEM_E2E_DIRECT_NETWORK=true` browser
  option. Time-dependent renewal is not a complete hosted-browser journey.
  Refunds/disputes do not automatically revoke access in the current provider;
  manual revocation is required, as documented in the payment module.
- Waffo: monthly/yearly/Lifetime checkout, live trial/active status matching,
  scheduled cancellation, settled callback state, and a read-only live GraphQL
  query/status/refund-enum contract. Added lifecycle cases perform real full
  merchant refunds and immediate monthly/yearly plan replacement. Refund success
  requires a terminal provider result and local revocation, not merely an accepted
  ticket; a provider-stalled refund is a failing check. The refund case allows
  35 minutes for asynchronous execution, based on an observed 23-minute sandbox
  refund. All seven cases, including both lifecycle additions, passed in one
  complete live run on 2026-11-05 (13.7 minutes); see
  [the dated coverage report](test-coverage-review-2026-11-05.md).
  Scheduled next-period execution and the customer self-service portal are
  separate boundaries.

Do not count a blocked, interrupted, skipped, or mocked-only payment run as a
live sandbox pass. Retain the failing trace, fix or explain the failure, and
rerun the affected suite. If an upstream schema differs from its SDK examples,
validate the actual schema and add a shared-query contract check, as Waffo does.

## Merge decision

Review dependency release notes and migrations alongside the lockfile diff.
Check test counts and skipped cases, then require a green local suite and built
Worker suite. For affected external integrations, require the corresponding
sandbox run or explicitly record the unverified boundary. Security advisories
remain a separate assessment: a green test suite or Knip report does not close
`pnpm audit --prod` findings. The previously accepted implementation decisions
still apply.
