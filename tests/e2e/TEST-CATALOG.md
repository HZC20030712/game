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
- Local state: `.cloudflare/e2e-state/` (recreated for every run)

Playwright starts Vite on the configured `PORT` and points both CF
migrations and the Cloudflare Vite plugin at the same isolated local state.
This keeps E2E data separate from the developer's `.cloudflare/state` database.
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
| 1b | Auth indexing exclusion | English and Chinese auth pages emit noindex in server-rendered HTML and remain crawlable in robots.txt so search engines can process the directive. Private application paths remain disallowed. |
| 2 | Home login modal opens | Open `/`, click the navbar login button, verify the login dialog and credential inputs are visible, and assert no browser errors. |
| 3 | Mobile auth actions avoid hydration errors | Open the mobile navigation, verify its login and registration controls are usable, assert that it emits no nested-button hydration error, then verify the login control routes to `/auth/login`. |
| 4 | Health check responds with pong | Call `/api/ping` and verify `{ "message": "pong" }`. |
| 5 | Scroll-reveal sections stay accessible across JS, anchor, focus, and reduced-motion modes (`specs/scroll-reveal.spec.ts`) | Open `/#pricing` and `/` with JavaScript disabled and verify all `ScrollReveal` sections remain visible; with JavaScript enabled verify zero hydration/console errors, anchor loads keep in/above-viewport sections visible, below-fold sections reveal on scroll and immediately on keyboard focus, and `prefers-reduced-motion: reduce` keeps all sections immediately visible without animation. |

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
| 7 | Credential forms submit over POST without JavaScript | With JavaScript disabled, submit `/auth/login` and `/auth/register` natively. Verify requests use `POST`, credentials never appear in any request or redirected URL, invalid credentials redirect back with an error alert, valid login sets the session and redirects to the validated `callbackUrl` (falling back safely on external URLs), and valid registration creates the account and redirects to the check-email state. |

### Private query cache isolation

**Files:** `specs/private-query-cache.spec.ts`,
`tests/unit/private-query-cache.test.ts` | **Priority:** P0

- Sign out as A and sign in as B without reloading the document. Files and API
  keys must belong to B, including while B's requests are pending.
- Switch identity from another tab. Hold the receiving tab's session response
  to verify A's transient API key secret is discarded on the identity-change
  notification. After B is confirmed, create and dismiss B's one-time
  secret without a document reload and verify B's key list.
- Cancel old private queries on authentication changes; delayed responses must
  not repopulate the removed cache. Public cache entries remain available.
- Retain pagination placeholders only within the same user's query scope.
- Hold an ordinary same-user session refresh while the password form has a
  draft. Keep the form usable during revalidation, allow further edits, and
  retain both inputs after the session is confirmed.
- Refresh the same user's session while API key creation is pending. After the
  response arrives, display the one-time secret and include the key in the list.
- Refresh the session with a secret dialog open. Keep its controls usable for
  the same user; discard the dialog when refreshed cookies identify another
  user without a storage notification.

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

## Subscription event ordering and expiry

- Active subscriptions past a known period end, and trials past a known trial or period end, do not grant paid entitlement. The billing portal remains available instead of an upgrade action. Unit coverage in `payment/current-plan.test.ts` and `payment/billing-card.test.ts` also verifies this when no free plan is enabled.
- A newer valid period restores entitlement; Lifetime and legacy records without end dates retain their existing behavior.
- Creem cancellation is terminal: later lifecycle events do not reactivate a canceled subscription, and events arriving before checkout still retry.
- Signed Creem unit journeys (`payment/creem-provider.test.ts`) deliver old and equal-timestamp events after recovery and plan changes, verify current trial/cancellation fields, reconcile duplicate subscription rows, and interleave concurrent deliveries in one clock tick. Provider query failures and write conflicts must retry without rolling back state. `payment/creem-sdk-contract.test.ts` exercises subscription/product lookup with the installed SDK and intercepted HTTP.

### Waffo live query contract

The sandbox suite executes the same GraphQL subscription query as the webhook
handler against a valid nonexistent order ID, and checks the live payment-refund
enum. This read-only case does not require a webhook tunnel. It protects the
`String!` order argument and `refunded` status contract that differ from SDK
examples and webhook payloads. Local signed-event tests cover all four query
refund states (`none`, `pending`, `failed`, `refunded`).

### Hosted checkout promotion codes

Stripe and Waffo sandbox suites apply a one-use promotion code on the hosted
checkout for four journeys: Lifetime at 100% off ($0) and 50% off, and the first
monthly subscription period at 100% off and 50% off. Each journey must return to
Billing with one paid payment row for the list price; Stripe checks also confirm
the discounted provider total. Codes are created and removed by the suite.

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

## Newsletter subscription UI

**File:** `specs/settings-newsletter.spec.ts` | **Priority:** P1

Verifies the subscribe/unsubscribe journey through the signed-in settings UI and
the public waitlist form. Local E2E runs without provider credentials, so the
newsletter module tracks subscriptions in process memory when Vite runs in `e2e`
mode; the journey is real (server functions, cache invalidation, persisted state)
but no external provider is contacted.

| # | Test name | Flow |
|---|---|---|
| 1 | User subscribes and unsubscribes | Sign in, open `/settings/notifications`, verify the switch starts off (signup auto-subscribe is skipped in E2E mode), toggle it on, toggle it off, toggle it on again, reload, and verify the persisted on state. |
| 2 | Waitlist subscribes an address | Open `/waitlist`, submit a test address, verify the request succeeds and the form resets. |

## Mobile navigation

**File:** `specs/navbar-mobile.spec.ts` | **Priority:** P1

Verifies narrow-viewport navigation both after hydration (mouse, keyboard, and
touch) and before hydration with JavaScript disabled.

| # | Test name | Flow |
|---|---|---|
| 1 | Hydrated modal focus and dismissal | Open the mobile drawer on a narrow viewport, verify focus stays trapped across Tab/Shift+Tab, Escape and close button restore focus to the toggle, collapsible groups work by keyboard without hydration or nested-button warnings, auth links remain reachable, and resizing to desktop dismisses the drawer. |
| 2 | SSR progressive-enhancement fallback without JavaScript | Load a marketing subpage on a narrow viewport with JavaScript disabled. Verify the brand link navigates back to `/`, opening the native `<details>/<summary>` fallback exposes core top-level, grouped, and auth navigation links, and navigating through them works without JavaScript. |

## Keyboard Focus Visibility

**File:** `specs/keyboard-focus.spec.ts` | **Priority:** P1

Verifies that keyboard `:focus-visible` outlines remain visible and distinct from
unfocused and active states in light mode, dark mode, and `forced-colors: active`
mode across custom and ghost interactive controls.

| # | Test name | Flow |
|---|---|---|
| 1 | AI preset buttons show keyboard focus outlines | Open `/ai#image-captioning` in light, dark, and forced-colors modes, move keyboard focus across both inactive and selected preset buttons, and verify a visible non-zero `:focus-visible` outline. |
| 2 | Login password visibility toggle shows keyboard focus outline | Open `/auth/login` in light, dark, and forced-colors modes, Tab from the password input to the visibility toggle button, and verify a visible non-zero `:focus-visible` outline. |
| 3 | Mobile menu trigger and close button show keyboard focus outlines | Open `/` at a mobile viewport in light, dark, and forced-colors modes, reach the mobile menu trigger by keyboard, open the menu, verify the close button and restored trigger each show a visible non-zero `:focus-visible` outline. |

## Miami open world

Enter the third-person district, enter and exit a nearby vehicle, use a shop or job marker, and switch back to the harbour overview.
