# Account deletion

Account deletion uses the same lifecycle checks for self-service deletion and
Better Auth admin removal. It does not cancel a subscription automatically.
Users must resolve billing through the provider portal first.

The lifecycle tables (`account_deletion`, `user_mutation_lock`, and
`account_checkout`) are application tables defined in `src/db/app.schema.ts`.
The project keeps the existing `auth.schema.ts` / `app.schema.ts` split.

## Email confirmation for self-service deletion

Both password and Google-only accounts must confirm through their account email.
Requesting deletion from Security sends a one-time link valid for 15 minutes; it
does not start resource cleanup or sign the user out. The recipient and site
origin come from server configuration and the authenticated account, not request
input. Failed delivery returns 503 and leaves the account intact.

The link opens `/delete-account`. The user must sign in to the same account, then
explicitly confirm. Only `POST /api/auth/delete-user` with the email token runs
the lifecycle below. GET requests to Better Auth's deletion callback return 405,
so opening or previewing a link cannot delete an account. Invalid, expired, or
used tokens do not authorize deletion. Successful deletion clears the session
cookies as well as removing the database session.

Better Auth consumes the token before running lifecycle checks. If billing
checks or storage cleanup fail, resolve the problem and request a new email
through Security. The durable cleanup manifest still supports resuming the
remaining work. Admin removal uses administrator authorization and the same
lifecycle protections; it does not require the target user's email confirmation.

Local E2E uses a bounded in-memory inbox for `e2e-*@example.test` deletion emails.
Reading it requires the existing DEV + e2e mode + secret gate; no email is sent
externally, and the inbox is unavailable in production.

## Lifecycle

1. Acquire the user's durable mutation lock. Uploads and checkout creation use
   the same lock, including their external calls.
2. Reject unresolved checkouts and subscriptions that have not ended. Unknown,
   active, trialing, overdue and pending subscription states block deletion.
   Canceling renewal alone does not end an active billing period.
3. Save an `account_deletion` manifest, without a user foreign key, containing
   owned R2 keys and minimal billing references. This marker prevents new
   uploads/checkouts, even with an old cached session.
4. Delete owned R2 objects and checkpoint the remaining keys after each deletion.
5. Let Better Auth remove the account, then mark the manifest completed. Completed
   manifests have a retention deadline 90 days after successful deletion.

`beforeDelete` protects self-service deletion. Account and user database hooks
also protect admin removal before credentials disappear. Better Auth 1.6.33
revokes sessions before admin removal hooks: a rejected admin removal can sign
the target out, but credentials remain usable for signing back in.

A failed cleanup returns an error and preserves the user, credentials, ownership
records and remaining cleanup manifest. Retry deletion through Security or admin
removal. Objects already deleted cannot be restored; this is resumable cleanup,
not a transaction across D1 and R2. A checkpoint write failure may cause a key to
be deleted again; R2 deletion is idempotent.

## Checkout reconciliation

`account_checkout` records an intent before contacting Stripe, Creem or Waffo.
At deletion, an intent is resolved by a matching paid webhook-backed `payment`
record belonging to the same user, or by an explicit operator resolution. A
provider timeout, a canceled browser redirect, or elapsed local time cannot prove
that a hosted checkout can no longer charge the user.

Abandoned or failed checkouts therefore require reconciliation. Check the stored
provider and provider session ID (or hosted payment reference) against the
provider dashboard. Expire/cancel any still-payable checkout, synchronize missing
payment/subscription webhook state, then set that specific intent's `resolved_at`
to a millisecond timestamp only once no payment can be created by it. Resolution
does not bypass the separate subscription check. Never bulk-clear unresolved
intents by age. Provider API calls that time out before returning an ID require
manual reconciliation using the user's customer record and request time.

Billing safety depends on accurate webhook state. Before enabling deletion on an
existing deployment, reconcile previously issued checkouts and subscriptions:
legacy open checkouts have no intent row and cannot be discovered locally.

## Recovery and retention

Ordinary failures release the lock. A terminated Worker or failed unlock can
leave `user_mutation_lock` behind. Confirm the request is no longer running and
reconcile its external result before deleting that specific orphaned lock. Locks
never expire automatically while external work might still be executing.

A `pending` manifest needs another deletion attempt. A `ready` manifest has no
remaining objects; retry the account deletion. If the user is already absent but
the completion hook failed, an operator should verify the empty manifest and mark
it completed, setting retention to 90 days from completion.

No scheduler is added by this change. Operators should periodically purge only
completed manifests whose `retain_until` has passed, for example with this D1 SQL:

```sql
DELETE FROM account_deletion
WHERE status = 'completed'
  AND retain_until < CAST(strftime('%s', 'now') AS INTEGER) * 1000;
```

Never purge pending manifests or live mutation locks as part of retention.

## File ownership and deployment

New avatars are public but user-scoped and tracked in `user_files`. All tracked
uploads are included in deletion. Do not infer ownership from `user.image`: it is
editable and could point at another user's file. Historical public uploads that
have no ownership record require a separate, verified inventory before cleanup.
Deleting the R2 origin object cannot recall public copies already cached by a
browser or CDN.

Apply migration `0006_account_deletion.sql` before deploying the code. It adds
only lifecycle tables; it does not cancel remote subscriptions, alter historical
payment rows, or remove objects. Local verification uses isolated D1/R2 state and
mocked provider failures; no production billing or storage action is required.
