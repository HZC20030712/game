# Private query cache isolation

Private TanStack Query keys use `['private', userId, resource, ...params]`.
Files, API keys, billing, linked login accounts, newsletter status and admin user
lists all use this scope. Pagination placeholders are reused only within the
same confirmed user identity. A missing, pending, refreshing or failed session
cannot enable a private query or display another user's cached result.

`usePrivateSession` supplies a stable user identity and a separate `isReady`
query gate. During ordinary background revalidation, private query keys retain
the same user while `enabled` becomes false. Cached account-provider data stays
attached, so password forms do not switch branches and lose their drafts.
Read functions consume the
query's AbortSignal, including TanStack Start server functions and Better Auth
requests. Mutation invalidation targets the owning user's keys; checkout return
also invalidates that user's billing query. Mutations use
`usePrivateMutationUserId`, which retains the session user during background
revalidation so pending operations keep their per-call callbacks. Actual identity
changes still change mutation keys and remount the protected layout.

The Query provider cancels and removes private queries on successful sign-in,
sign-up, sign-out and impersonation changes. It removes private
mutation-cache entries too. It keeps public query entries. Cancellation precedes
removal, so a delayed response cannot recreate a removed query.

Authentication changes notify other tabs through a localStorage event containing
only a random nonce. Other tabs clear private caches and refetch their sessions.
Better Auth's existing focus/online revalidation remains the fallback when storage
is unavailable. Session errors withhold private data until identity can be
confirmed again.

The protected layout remounts its contents when the user changes or an identity
change notification arrives. This also clears local private state outside Query,
such as the one-time API key dialog. Ordinary session revalidation temporarily
hides the layout while retaining form state for the same user. The visibility
boundary also reaches Dialog, AlertDialog, Sheet and Drawer portals through React
context: their portal roots are hidden and inert while identity is revalidated.
The portal contents stay mounted so a same-user refresh retains one-time secrets
and pending operations; an actual identity change still remounts the layout.

Removing a mutation from the client cache does not undo a server mutation that
has already started. Server-side authorization and ownership checks remain
required; client cache isolation is not an authorization mechanism.

Verification lives in `tests/unit/private-query-cache.test.ts` and
`tests/e2e/specs/private-query-cache.spec.ts`. The browser tests deliberately keep
the original document alive: reloading would clear the in-memory QueryClient and
would not exercise the account-switch regression.
