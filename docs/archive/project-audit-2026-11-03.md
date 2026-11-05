# TanStack Start SaaS Template Audit and Optimization Recommendations

Audit date: 2026-11-03. Baseline: `main`, [`54b6bb72`](https://github.com/MkFastHQ/mkfast-template/tree/54b6bb720acb8aef06cbe5c064367a001fc455d6).

> Archived audit: the findings, line references, and verification results below describe the baseline above, not the current codebase. Source links are pinned to that baseline. For subsequent maintainer-approved scope and tradeoffs, see [Accepted Implementation Decisions](../others/implementation-decisions.md).

## Conclusion

The project provides a complete set of core SaaS modules, with substantial work already invested in provider abstractions, server-function boundaries, payment tests, internationalization, and SEO. The highest-priority improvements concern production business rules: eligibility and quotas for paid resources, timely revocation of access, consistency between account deletion and external resources, and deployment configuration. There is no evidence supporting a large-scale rewrite or a move to microservices.

This report distinguishes three kinds of evidence: **confirmed in code**, **verified by execution**, and **architectural recommendation / conditional risk**. The audit did not access production Cloudflare configuration, production databases, or payment dashboards. It did not perform real payments, send email, generate AI content, run load tests, or conduct destructive testing. Public-endpoint abuse risks assume that service credentials are configured and upstream protections are ineffective.

Priorities:

- **P1**: Address before opening registration, accepting payments, or offering a public demo; these findings affect permissions, funds, resource costs, or the correctness of core operations.
- **P2**: Address in the next iteration; these findings affect reliability, user experience, performance, and maintenance costs.
- **P3**: Address as the template becomes a production product and usage grows.
- This audit did not confirm an unconditional severe vulnerability requiring a P0 rating. A Critical rating in a dependency audit is an upstream advisory severity, not automatically a P0 for this project.

## Verification Results

| Check | Result | Notes |
|---|---|---|
| `pnpm lint` | Passed | Checked 328 files; some directories and rules are excluded |
| `pnpm test` | Passed | 25 test files, 205 tests |
| `pnpm typecheck` | Passed | Includes locale/content generation |
| `pnpm locale:check` | Passed | All 796 translation keys match |
| `pnpm build` | Passed with warnings | Large-chunk notices and a CSS sourcemap warning |
| `pnpm knip` | Failed | 3 unused files, 3 unused dependencies, 5 unused exports, and 1 unused type; template extension interfaces require manual review |
| `pnpm audit --json` | Advisories reported | 57 total: 5 Critical, 19 High, 22 Moderate, 11 Low |
| `pnpm audit --prod --json` | Advisories reported | 19 total: 1 Critical, 4 High, 8 Moderate, 6 Low; the production dependency graph still includes CLI tools and build tooling, so this is not a count of exploitable Worker vulnerabilities |
| Local browser spot checks | Completed | Homepage at desktop width 1440px and mobile width 375px, mobile navigation, and password reset page |
| Full Playwright suite / production smoke / payment sandboxes | Not run in this audit | Relevant tests were reviewed; passing unit tests are not treated as end-to-end verification |

Browser observations: the homepage had no horizontal overflow at the checked sizes. Opening mobile navigation left focus on the external toggle, and dispatching Escape did not dismiss the menu. Mobile navigation produced a Base UI `nativeButton` configuration warning. Directly opening a password reset URL with a test token confirmed a hydration mismatch, after which the client recovered the form. No password reset request was submitted.

This audit did not modify application code or dependencies. It added this report and a git-ignored local preview launch configuration; the preview server was stopped.

## Module Assessment

| Module | Existing strengths | Priority gaps |
|---|---|---|
| TanStack Start / Router | Clear SSR, file-based routing, Server Functions, and Query integration | Consistent SSR inputs, authoritative server-side permission checks, bundle size |
| Auth / Admin | Email verification, Google token verification, admin middleware, exclusion of sensitive customerId fields from public input | Revocation with cookie caching, reauthentication before account deletion, propagation of admin-operation errors |
| Payment | Three providers, validated return URLs, order ownership checks, refund and duplicate-event tests | Entitlement expiry, event consistency, provider migration, coordination with account deletion |
| D1 / Drizzle | Separate application/auth schemas, migrations, common indexes | Deployment migration procedure, deletion and retention policies, reconciliation and resource-cleanup jobs |
| Storage / R2 | Ownership checks for private downloads, UUID filenames, attachment downloads for dangerous types, nosniff | Aggregate quotas, ownership of public files, upload body limits, cleanup compensation |
| AI | Input validation, model selection, provider wrappers, some pure-logic tests | Identity, entitlements, billing quotas, concurrency limits, total budget |
| Mail / Newsletter | Separate providers, authentication-email failure handling, cached subscription status | Confirmed subscriptions, abuse prevention, duplicate-send controls, timeouts, asynchronous jobs |
| Cache / Notification | KV fallback behavior, unified notification entry point | Eventual-consistency boundaries, reliable notification delivery, structured logs |
| UI / Settings | Shared components, form validation, responsive layouts, theme switching | Error states, cache isolation across identity changes, accurate operation feedback, mobile focus management |
| Blog / SEO / i18n | canonical/hreflang, structured data, sitemap, locale fallback, key validation | Build-time Markdown processing, performance as content grows |
| CI / Dependencies | Lockfile, lint/test/build/typecheck before deployment | PR checks, dependency-advisory triage, protection against configuration drift |

## P1: Priority Business Rules and Boundaries

### A1. Add identity and budget controls to paid AI calls

**Confirmed in code.** Image generation at [src/api/ai.ts:323](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/api/ai.ts#L323), along with the other AI functions in that file, has validators but no authentication, user quotas, concurrency limits, or total-budget checks. The CSRF protection configured at [src/start.tsx:17](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/start.tsx#L17) blocks a class of cross-site requests but does not stop scripts from calling the service directly.

Once fal.ai/Cloudflare credentials are configured, anonymous callers can repeatedly submit valid requests and incur service charges. Even if the product needs an anonymous demo, it should explicitly provide a limited trial allowance.

Recommendation: introduce a shared `requireEntitlement` / quota service. Atomically reserve quota before paid calls and refund it according to policy on failure. Also limit account/IP request rates and concurrency, and set a daily total budget. Give public demos separate credentials and a separate low budget. Do not implement strict quotas with read-modify-write counters in eventually consistent KV.

Acceptance criteria: anonymous users, unverified users, exhausted free quotas, and excessive concurrency do not trigger paid provider calls; retries do not deduct quota twice; billing operations can be traced by request ID.

### A2. Do not use a one-hour cookie cache as the authoritative permission source for sensitive APIs

**Confirmed in code and dependency implementation.** [auth.ts:114](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/auth/auth.ts#L114) enables a one-hour cookie cache. Calls to `getSession` in [admin-middleware.ts:57](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/middlewares/admin-middleware.ts#L57), [auth-middleware.ts:43](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/middlewares/auth-middleware.ts#L43), and [storage/file.ts:27](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/routes/api/storage/file.ts#L27) do not disable that cache.

The installed Better Auth 1.6.33 can return a cached user/session directly when a valid signed cache is present, without querying D1. A banned user, a user whose session was revoked, or an admin whose role was downgraded may therefore retain access to these custom endpoints for approximately one hour by keeping the old cookie. This does not mean that all sensitive Better Auth endpoints are affected: some library operations force an authoritative session lookup.

Recommendation: use `query: { disableCookieCache: true }` for admin APIs, file reads/writes, entitlement checks, and similar operations, and explicitly validate the current user state. Ordinary display pages can retain a short-lived cache.

Acceptance criteria: after a ban, session revocation, or admin-role downgrade, custom endpoints immediately deny access even when the old cookie is retained.

### A3. Handle subscriptions and external resources before deleting an account

**Confirmed in code; consequences depend on whether the user has active subscriptions or objects.** [auth.ts:191](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/auth/auth.ts#L191) directly enables account deletion without a deletion lifecycle hook. [app.schema.ts:19](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/db/app.schema.ts#L19) and [app.schema.ts:64](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/db/app.schema.ts#L64) cascade deletion of payment and user_files records when a user is deleted.

Deleting records in D1 does not automatically cancel payment-platform subscriptions or clean up R2. A user may continue to be charged after deleting their account while losing access to the in-app billing controls. Objects can remain, and public avatars can still be accessed through their old URLs. Deleting metadata first also removes the information needed for later cleanup.

Recommendation: implement a recoverable deletion process: reauthenticate → check/handle active subscriptions → persist an object inventory and cleanup jobs → deactivate the account → retry external cleanup → delete or anonymize data according to financial retention policy. Admin-initiated deletion should follow the same rules.

Acceptance criteria: deleting an account with an active subscription, private files, and public avatars does not cause unexpected renewal charges or permanent orphaned objects; failed external calls can be retried. Private files generally return 404 after their metadata is removed; this finding does not claim that they remain anonymously readable.

### A4. Fix missing Waffo CI build variables and add configuration validation

**Confirmed in code; triggered when Waffo is selected.** [.github/workflows/deploy.yml:25](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/.github/workflows/deploy.yml#L25) passes Stripe and Creem product variables, but not `VITE_WAFFO_PRODUCT_PRO_MONTHLY`, `VITE_WAFFO_PRODUCT_PRO_YEARLY`, or `VITE_WAFFO_PRODUCT_LIFETIME`.

[src/env/client.ts:25](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/env/client.ts#L25) makes these fields optional, and [website.ts:38](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/config/website.ts#L38) converts missing product IDs to empty strings. In a clean CI checkout, configured GitHub secrets do not automatically become Vite build environment variables. Deployment may therefore succeed while the corresponding checkout cannot be started. The repository has a synchronization script, but the committed workflow does not include these variables.

Recommendation: add the variables and validate required product IDs/runtime secrets for the selected provider, failing before deployment when they are missing. Make environment correctness an executable check instead of relying entirely on deployment documentation.

### A5. Admin operations must recognize Better Auth error results

**Confirmed in code.** [use-users.ts:71](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/hooks/use-users.ts#L71) and `useUnbanUser` return Better Auth results directly without checking `result.error`. [user-detail-viewer.tsx:59](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/admin/users/user-detail-viewer.tsx#L59) displays success as soon as the promise resolves.

Better Auth can resolve with `{ data, error }` by default. Users may still see success when the session has expired, permissions are insufficient, or the endpoint rejects a ban. This is incorrect reporting of an admin-operation result, not a server-side permission bypass.

Recommendation: normalize errors as in [use-apikeys.ts:29](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/hooks/use-apikeys.ts#L29), throwing when `result.error` is present. Refresh lists and clear inputs only after confirmed success.

Acceptance criteria: mock 401/403 responses and business-operation failures; the UI preserves input and displays failure. Success feedback appears only after actual success.

### A6. After verifying Waffo signatures, also validate store ownership and the local order

**Confirmed in code and the SDK; no attack was tested against the real platform.** [waffo.ts:162](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/waffo.ts#L162) uses the public verification key for the relevant environment and additionally checks only `event.mode`. It does not check whether the event's storeId belongs to this site. The SDK's `verifyWebhook` returns JSON directly after signature verification; it does not replace store-ownership validation.

[waffo.ts:297](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/waffo.ts#L297) then creates a paid lifetime record using userId and priceId from event metadata. A party holding a valid signed event from another store in the same environment may cause this site to accept an entitlement grant for an order that does not belong to it. A valid signature proves that the event came from the payment platform, not that the transaction belongs to this site.

Recommendation: configure and strictly enforce a trusted-store allowlist. Persist a local order at checkout, binding the user, product, expected amount/currency, provider, and order reference. Update entitlements only after matching the webhook to that local order. Do not grant entitlements solely because metadata contains a local priceId.

Acceptance criteria: valid signed events from another store in the same environment cause no local payment or entitlement changes; legitimate site orders are processed normally. Existing invalid-signature and incorrect-mode tests do not cover this boundary. This should be the first priority for sites using Waffo.

### A7. Populate invoiceId when recovering Stripe one-time payments so refunds revoke access

**Confirmed in code and an existing test scenario.** [stripe.ts:574](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/stripe.ts#L574) can recover an existing checkout record with an empty invoiceId by session. [stripe.ts:839](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/stripe.ts#L839) marks it paid but explicitly does not update invoiceId.

If a subsequent full-refund event contains an invoiceId, [stripe.ts:896](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/stripe.ts#L896) does not fall back to looking up the session. [stripe.ts:923](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/stripe.ts#L923) matches only by invoiceId, potentially updating zero rows and retaining lifetime access.

Recommendation: populate a reliable invoice association when recovering a payment. If a refund has no match, use a constrained, safe fallback through PaymentIntent/session and raise an alert. [stripe-provider.test.ts:777](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/tests/unit/payment/stripe-provider.test.ts#L777) already covers recovery with an empty invoice, but asserts only paid/status. Add a continuous lifecycle test: checkout with no invoice → invoice.paid → full refund.

### A8. Prevent stale payment events from reverting state, and enforce entitlement expiry

**Confirmed in code.** [creem.ts:365](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/creem.ts#L365) parses event created_at but does not use it to control update ordering. The subscription.paid handler at [creem.ts:466](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/creem.ts#L466) unconditionally writes active/paid and clears cancellation flags.

Receiving an older paid event after canceled restores the state to active. The current-entitlement query at [payment.ts:152](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/api/payment.ts#L152) checks only paid/status, not periodEnd, so it may return a paid plan even after the previous period has expired. Waffo subscription updates also need ordering protection.

Recommendation: persist provider event IDs and processing state. Apply conditional updates based on subscription version/event time, distinguish terminal and recoverable states, and query the upstream current state for important conflicts. Entitlement checks should independently enforce expiry and define the renewal grace period. Periodically reconcile to recover missed webhooks. Deduplicating event IDs alone does not solve out-of-order delivery of different events.

Acceptance criteria: duplicate events, canceled → older paid, newer plan → older plan, expired active records, and legitimate subscription recovery all have defined outcomes.

## P2: Payment Reliability and Product Configuration

### E1. Recognize unique-constraint errors as wrapped by real D1 queries

**Confirmed in code and installed dependencies; wrapped-error detection behavior was also checked.** [waffo.ts:511](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/waffo.ts#L511) and [creem.ts:817](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/creem.ts#L817) check only the outer Error.message for a unique constraint. The current DrizzleQueryError wraps SQL/parameters in the outer error and puts the actual constraint information in cause, so duplicate webhooks may return 500 and keep retrying.

The unique constraint still prevents duplicate data; this is an idempotent-response and availability issue. Reuse Stripe's cause-chain detection or use database conflict handling with an explicit conflict target. Tests should use realistic wrapped errors instead of mocking only a bare Error.

### E2. Synchronize priceId and billing interval when Creem plans change

**Confirmed in code; triggered by upstream plan changes.** The subscription.update handler at [creem.ts:724](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/payment/provider/creem.ts#L724) synchronizes only the period and some status fields; the paid handler does not update the product either. After switching from monthly to yearly billing, upgrading, or downgrading, the local system still maps the plan using the old priceId.

Recommendation: synchronize the product and interval from trusted sub.product data, with event-ordering protection. Cover upgrades, downgrades, and monthly/yearly changes in tests instead of checking only active/canceled states.

### E3. Separate usage entitlements from billing-management access

**Confirmed in code.** [payment.ts:164](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/api/payment.ts#L164) filters out past_due/unpaid subscriptions and returns the free plan. [billing-card.tsx:227](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/settings/billing/billing-card.tsx#L227) then shows only an upgrade action, removing the portal entry point from that page for overdue users.

Recommendation: return entitlement and billing subscription separately from the API. Even when usage entitlements are suspended, users should be able to manage the original subscription, update their payment method, and view outstanding balances, rather than being directed to purchase again. Acceptance coverage should include self-service recovery after a failed renewal.

### E4. Distinguish historical prices from purchasable prices

**Conditional configuration defect.** [pricing-card.tsx:32](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/pricing/pricing-card.tsx#L32) selects the first price for the billing interval without filtering disabled prices. [price-plan.ts:49](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/lib/price-plan.ts#L49) checks only ownership.

When an old price is disabled but retained for existing-customer mapping, and a new price is added for the same interval, the UI may still select the old price. Keep historical price-resolution APIs and provide separate resolution for purchasable prices. Check plan/price enablement and ownership in both the UI and the server-side checkout handler; apply the same validation to Creem.

### E5. Define migration boundaries for existing payment providers

**Architectural recommendation; selecting one provider for an empty database is unaffected.** payment has no provider field, and user has only one customerId. The portal passes that ID to the currently selected provider. After switching providers, an old customer ID may be sent to the new service, while old webhooks are rejected by routes for inactive providers.

Recommendation: store `(userId, provider, customerId)` mappings, the payment provider, and provider-scoped unique keys. Route existing webhooks and portal requests according to ownership. If the template does not support live migration yet, explicitly prohibit direct switching with existing subscriptions and document migration requirements.

Creem's lack of automatic entitlement revocation on refunds and Waffo's revocation after any successful refund are already documented in docs/payment.md. These are product-policy/capability boundaries, not new defect findings. A production product requiring different rules should define and test them separately.

## P2: Security, Resources, and User Flows

### B1. Require confirmed newsletter subscriptions and limit email abuse

**Confirmed in code.** [newsletter.ts:57](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/api/newsletter.ts#L57) accepts anonymous email addresses and sends a welcome email after subscribing them. [newsletter/provider/resend.ts:33](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/newsletter/provider/resend.ts#L33) sets `unsubscribed` to `false`. A third party can submit another person's email address, resubscribe an unsubscribed contact, and trigger repeated emails. Automatic subscription after registration also happens before email verification. The contact form at [contact.ts:14](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/api/contact.ts#L14) has a separate spam risk, but its recipient is fixed; it is not an open mail relay.

Recommendation: use double opt-in; do not overwrite an unsubscribed state before confirmation. Add per-email/IP cooldowns, overall limits, and duplicate welcome-email suppression. Tie registration subscriptions to explicit consent and email verification. Remove the fixed three-second wait and send retryable welcome emails through background jobs.

### B2. Public uploads also need ownership, quotas, and lifecycle management

**Confirmed in code.** [user-files.ts:99](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/api/user-files.ts#L99) does not pass userId or create user_files records for public folders. A verified account can repeatedly upload files within the allowed size to public directories such as avatars. Default file-type restrictions are broad, and only a per-file size limit exists.

Recommendation: record the owner, purpose, size, and state of every object; public/private should differ only in access policy. Restrict avatars to decodable images and re-encode them. Set per-user total storage, file-count, and rate limits, and delete old objects when replacing avatars. Compensate when R2 succeeds but D1 persistence fails, or reclaim those objects through a periodic job.

Existing random filenames and attachment-download policies are effective. This issue should not be described as arbitrary overwriting of other users' files or confirmed XSS.

### B3. Enforce size limits before parsing and copying uploads

**Confirmed in code; no load testing was performed.** [user-files.ts:97](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/api/user-files.ts#L97) performs `arrayBuffer()`/Buffer conversion before [r2.ts:207](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/storage/provider/r2.ts#L207) constructs a File and validates its size. For multipart Server Function requests, TanStack also calls `request.formData()` before executing function middleware.

Recommendation: establish a body limit at the entry point and enforce it while reading the stream; do not rely solely on Content-Length. Where appropriate, use a dedicated streaming upload endpoint that can authenticate first. At minimum, check `File.size` before allocating an additional buffer, although this does not remove the earlier multipart parsing cost. Authentication inside the function alone cannot solve this issue.

### B4. Restore reauthentication requirements for account deletion

**Confirmed in code.** [auth.ts:124](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/auth/auth.ts#L124) explicitly sets `freshAge: 0`. The deletion UI submits an empty object, and no deletion-confirmation email is configured. An older session that remains valid can be used directly for destructive account deletion.

Recommendation: verify the current password for password-based accounts; require reauthentication or email confirmation for OAuth accounts. Set a reasonable freshness window. This is hardening for an authenticated sensitive operation, not an anonymous account-deletion vulnerability.

### B5. Isolate private Query caches by identity

**Code gap confirmed; cross-tab disclosure was not reproduced.** Query keys in [use-user-files.ts:14](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/hooks/use-user-files.ts#L14) and [use-apikeys.ts:9](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/hooks/use-apikeys.ts#L9) do not contain userId. Signout at [sidebar-user.tsx:59](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/layout/sidebar-user.tsx#L59) only navigates; it does not clear the cache.

Recommendation: include userId/tenantId in private query keys. On identity changes, cancel in-flight requests and remove private caches; revalidate routes when permissions change. Reuse `keepPreviousData` only for pagination within the same identity. Do not confuse an existing cached list with the server allowing user B to read user A's data.

### B6. Do not present list errors as empty lists

**Confirmed in code.** [files-page-content.tsx:13](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/settings/files/files-page-content.tsx#L13), along with the API Key and admin users content components, consumes only `data/isLoading`, falling back to `[]` and 0.

Recommendation: distinguish initial loading, a genuinely empty result, an initial error, and a background-refresh failure. Provide retry controls; map 401/403 to reauthentication or permission-denied states. Do not tell users that they have no files/users when the service has failed.

### B7. Fix the password reset page hydration mismatch

**Reproduced in the browser.** [reset-password-form.tsx:29](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/auth/reset-password-form.tsx#L29) reads the token from `window.location` only in the browser. During SSR the token is null, so the server renders an invalid-link message while the client's first render produces a form.

Recommendation: parse token/error consistently with route `validateSearch`, then use the same search values on the server and client. Acceptance checks should navigate directly to a token-bearing link and capture pageerror/console errors. Checking only that the form eventually appears misses the problem.

### B8. Give the mobile menu complete Dialog/Sheet behavior

**Confirmed in code, with partial browser verification.** [navbar-mobile.tsx:83](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/layout/navbar-mobile.tsx#L83) declares a modal dialog on an ordinary div. Opening it does not move focus inside, Escape does not close it, and the close button is outside the dialog. The browser also reports a mismatch between CollapsibleTrigger's `nativeButton` setting and the actual button.

Recommendation: reuse the existing Dialog/Sheet to provide initial focus, focus containment, dismissal, and focus restoration. Place the close control inside the modal content and align Base UI render/nativeButton semantics. Add dedicated keyboard/accessibility tests; do not mix assertions about colors, spacing, or wording into functional E2E tests.

### B9. Restore the intended destination after login

**Confirmed in code.** [auth-middleware.ts:22](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/middlewares/auth-middleware.ts#L22) does not preserve the original path when redirecting to login, and login defaults to the dashboard.

Recommendation: pass a normalized internal returnTo and preserve necessary query parameters. Validate the URL origin/path to prevent open redirects. Cover returning from `/settings/files`, the billing page, and an expired session.

## P2: Performance, Dependencies, and Engineering Quality

### C1. Measure and break down shared bundles before optimizing content processing

**Measured production build:** main `index` JS: 924.80 kB, gzip 293.18 kB; dashboard chunk: 383.56 kB, gzip 112.18 kB; CSS: 224.56 kB, gzip 34.36 kB. The build warns about chunks larger than 500 kB.

These are artifact sizes, not the actual initial download for every route, and not measured Web Vitals. This audit did not measure mobile performance on a slow network. Add a bundle analyzer and define route-level JS/CSS budgets before deciding how to split bundles.

The universal loader in [blog/$slug.tsx:21](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/routes/blog/$slug.tsx#L21) statically depends on Markdown parsers and content collections. [changelog.tsx:11](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/routes/(pages)/changelog.tsx#L11) parses all releases on every invocation. Prefer generating HTML during the Content Collections build, or returning only the current page's content through a server function, to avoid repeated browser parsing and sending the entire collection. Do not attribute the whole homepage bundle to Markdown without analysis.

### C2. Make dependency auditing continuous and classify advisories by reachability

The current package.json contains 61 dependencies, 21 devDependencies, and 29 overrides. Measured advisory counts appear in the verification table above.

Key dependency chains:

- `@react-email/preview-server → next@16.1.7`: multiple High/Critical advisories. This belongs to the email-preview toolchain; it does not establish that the production SaaS is a vulnerable Next.js application. Upgrade the email tooling and limit preview-server exposure.
- `@content-collections/core → serialize-javascript@6.0.2`: code-injection and other advisories. Content currently comes from the repository, and the audit did not demonstrate that untrusted external objects can reach this path. The build dependency still needs updating.
- `better-auth@1.6.33`: current advisories depend on Magic Link, OAuth Proxy, deviceAuthorization, or the PostgreSQL rate-limit adapter. The project enables only bearer/admin/apiKey/emailHarmony/cookie integration and uses D1 SQLite, so those triggering conditions are not met.
- `shadcn → zod@3.25.76`, `creem → MCP SDK → express/body-parser`, and the old seroval override: presence in the dependency graph does not mean the corresponding server or CLI functionality runs in the Worker. Assess the bundled output.

Recommendation: review both the full audit and production audit. Record the affected version, reachable path, reason for deferral, and review date. Upgrade direct dependencies first, then apply necessary overrides and remove obsolete pins individually. Check compatibility across Better Auth core, the API Key plugin, and generation tools together. Do not blindly force all transitive dependencies across major versions or assume a patched version has been released solely from an advisory's patched range.

Classify shadcn, Vite plugins, and build-time tools appropriately. This improves maintenance and audit signal, but moving a package to devDependencies does not guarantee a smaller browser bundle; that still depends on the import graph.

### C3. Add PR quality checks and a release migration procedure

**Confirmed in code.** [.github/workflows/deploy.yml:3](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/.github/workflows/deploy.yml#L3) runs only on pushes to main and manual triggers. Its checks can prevent deployment after a failed build, but they are not configured as pre-merge PR checks in the repository.

Recommendation: run lint, unit tests, typecheck, locale parity, and build in an independent PR CI workflow. Keep production deployment separate and do not provide deployment secrets to untrusted PRs. Keep E2E local-first, as the project requires; do not add every payment sandbox to every CI run in the name of completeness.

The workflow has no D1 migration step, although the project has schema migrations. Define pre-release migration/compatibility checks, expand-contract ordering, D1 recovery drills, and failure handling. Do not run `db:push` against production unconditionally. Reassess the interruption semantics of `cancel-in-progress: true` if migrations are added.

### C4. Validate environment configuration and apply least privilege to credentials

**Architectural recommendation.** Many client-side and server-side provider settings are optional, delaying errors until a user's first invocation. Validate configuration according to enabled modules and provide preflight results that do not expose secrets.

The default auth secret at [src/env/server.ts:13](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/env/server.ts#L13) is misleading, but it is not passed directly to `betterAuth({ secret })`, nor does env-core write it back to process.env. The installed Better Auth rejects its library default in production when a real secret is missing, so this should not be reported as a template default that permits forged sessions. Remove the misleading default, unify configuration entry points, and reject explicitly configured weak secrets; the current library only warns for some short secrets.

[docs/env.md:78](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/docs/env.md#L78) documents one Cloudflare API token serving Mail, AI, and D1 tooling. Use separate tokens for deployment, database administration, and runtime Email/AI. Do not unnecessarily include deployment/database write permissions in runtime-secret configuration.

### C5. Narrow lint exceptions instead of overhauling generated components

**Confirmed in configuration.** [biome.json:79](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/biome.json#L79) disables rules for top-level hook calls, exhaustive dependencies, and others. Accessibility rules also have broad exceptions, and the entire db/data-table directories are excluded.

Recommendation: restore high-value correctness rules for application code, using scoped overrides for generated code and copied third-party code. Fix existing warnings incrementally and avoid a large amount of unrelated formatting churn.

The three devtools files and their three dependencies reported by Knip can be removed or connected to an explicit development entry point. Exported methods may be template extension APIs and need individual review; do not delete them all. Add `locale:check` to fast CI checks. It passes locally, but neither `check` nor the deployment workflow currently includes it.

### C6. Standardize observability, timeouts, and reliable side effects

**Confirmed in code, with architectural recommendations.** [observability.ts:16](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/lib/observability.ts#L16) converts Error objects to messages but uses JSON.stringify for other objects; this is not automatic redaction. Some providers log only generic failure events without correlation information.

Recommendation: structured events should include requestId, provider, eventId, duration, and outcome classification. Allowlist and redact fields while retaining the error types needed for diagnosis. Add timeouts and explicit failure checks to Mail/Notification fetch calls. Use queues or an outbox for side effects that require reliable retries.

The fixed three-second wait at [newsletter.ts:69](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/api/newsletter.ts#L69) adds latency without guaranteeing external consistency. [discord.ts:17](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/notification/provider/discord.ts#L17) logs non-2xx responses without throwing, allowing the caller to subsequently log delivery success. Make reported status match the actual outcome. Notification failure should neither block persistence of a payment nor silently cause permanent message loss.

[wrangler.jsonc:38](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/wrangler.jsonc#L38) sets trace sampling to 1; evaluate log volume and cost as usage grows. [ping.ts:9](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/routes/api/ping.ts#L9) proves only that the process can respond. A separate controlled readiness/operations check can verify critical dependencies without publicly exposing configuration details.

### C7. Define response-header and third-party-script policies

**Repository-level recommendation; production edge settings were not verified.** The code does not show a unified baseline for CSP/frame-ancestors/Referrer-Policy and similar headers. Production Cloudflare settings may provide them separately, so this does not establish that production responses lack them.

Recommendation: verify actual responses first. Start with CSP Report-Only, account for SSR inline scripts, theme scripts, and third-party scripts, then tighten the policy. HTML content currently comes from a trusted repository. Add an HTML sanitizer if CMS/user Markdown is accepted later; current use of `rehypeRaw` alone does not establish user-input XSS.

Analytics is gated to production, but [CrispChat](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/chatbox/crisp-chat.tsx#L18) is not, contradicting [docs/env.md:53](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/docs/env.md#L53). The local browser did attempt to load Crisp. Unify enablement conditions. For markets requiring consent, use consent state to control nonessential analytics/chat scripts instead of merely providing a cookie-policy document.

## P3: Product Readiness and Maintainability

### D1. Separate demonstration pages from functional application pages

[dashboard/index.tsx:7](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/routes/dashboard/index.tsx#L7) reads static data, and [dashboard/data-table.tsx:168](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/src/components/dashboard/data-table.tsx#L168) uses a timed promise to display a successful save without persistence. This is suitable as a component demo, but not as real operation feedback on the default landing page.

Recommendation: label demos clearly, disable unimplemented actions, or move examples to a separate page. The production default dashboard should show real user state, plan, usage, and available actions. Replace sample homepage partners, user counts, testimonials, and similar content with verifiable information before launching the brand.

### D2. Give module switches complete behavioral contracts

websiteConfig centrally controls many features, but enablement conditions are not fully consistent across providers, UI, APIs, and deployment configuration. Define disabled, misconfigured, and available states for each module, with explicit behavior for navigation, direct route access, APIs, background jobs, and health checks.

Extract genuinely repeated configuration validation, error structures, quotas, and job mechanisms first, while retaining the existing provider pattern. There is no need to introduce a complex plugin framework solely for directory symmetry.

### D3. Spend the testing budget on failures and state transitions

The existing 205 unit tests are a strong foundation, but some Server Function tests mock out validators/middleware, such as [payment-security.test.ts:12](https://github.com/MkFastHQ/mkfast-template/blob/54b6bb720acb8aef06cbe5c064367a001fc455d6/tests/unit/payment/payment-security.test.ts#L12). They verify handler logic, not the complete authentication chain.

Prioritize tests for old cookies after revocation, file isolation between two users, caches across account switches, third-party resubscription of unsubscribed addresses, concurrent quota usage, oversized uploads, compensation during account-deletion cleanup, admin-operation errors, password reset SSR, out-of-order payment events, and expired entitlements. Continue asserting behavior and database results; do not substitute visual wording or spacing for functional contracts.

## Recommended Execution Order

1. **Close paths to financial and resource loss first**: prioritize Waffo store ownership, Stripe refund associations, and Creem event ordering according to the providers actually enabled. In parallel, address AI identity/budget controls, immediate revocation for sensitive endpoints, and coordination between account deletion and subscriptions. Waffo build configuration and admin-operation errors are smaller changes that can be scheduled alongside these.
2. **Cover critical state transitions**: paid entitlements, email confirmation, upload ownership/quotas/cleanup. Pair each change with failure and concurrency tests.
3. **Improve reliability visible to users**: password reset hydration, list error states, identity-isolated caches, mobile navigation, and login return destinations.
4. **Establish an ongoing maintenance process**: PR checks, migration and rollback procedures, dependency updates, performance budgets, and structured operational information.

Low-cost changes with clear value can be completed first. Quotas, payment events, and account-deletion cleanup require database design and migrations; implement and verify them by business area instead of mixing them into a single comprehensive-refactor commit.
