# Hosted sandbox review — 2026-11-06

Scope: the payment changes made after the 2026-11-05 review (Stripe and Waffo
subscription sync without in-process retries, Stripe events without a local row,
Waffo SDK 0.28 with promotion codes) and new discount scenarios.

## Result

| Suite | Observed result |
| --- | --- |
| Stripe hosted sandbox | 10 tests. First full run: 9 passed, the Customer Portal plan change failed with `net::ERR_CONNECTION_CLOSED` while loading a Stripe page; the focused rerun passed. |
| Waffo hosted sandbox | 11 tests. Full run: 6 passed. The 4 discount tests failed in test setup (wrong GraphQL variable type in the store lookup) and passed after the fix. The plan change failed until the store webhook subscribed to `subscription.plan_changed`, then passed. |

Every scenario passed against the real provider, but not all in one clean full
run per provider.

## Scenarios

| Scenario | Stripe | Waffo |
| --- | --- | --- |
| Lifetime purchase | Passed | Passed |
| Lifetime full refund revokes access | Passed (26 s) | Passed (17.9 min, provider refund job) |
| Monthly / yearly subscription | Passed | Passed |
| Monthly → yearly → monthly | Passed (Customer Portal) | Passed (immediate replacement) |
| Cancellation and deletion webhooks | Passed | Cancellation scheduling passed |
| Lifetime with 100% code ($0) | Passed | Passed |
| Lifetime with 50% code | Passed | Passed |
| Monthly subscription, 100% first period | Passed | Passed |
| Monthly subscription, 50% first period | Passed | Passed |
| Declined card | Passed | Not covered |

## Observations

- The Stripe plan change produced two real compare-and-swap conflicts
  (`Concurrent Stripe subscription update`). Stripe redelivered both events and
  the final row was correct.
- Waffo shows a code field only when the session sets `allowPromotionCodes`; a
  $0.00 order still goes through the hosted card step.
- A quick tunnel must run with `--config /dev/null` and target `localhost`
  (the dev server listens on `::1`), as `tests/e2e/waffo/README.md` describes.
