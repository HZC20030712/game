# CF migration validation

First validated on 2026-10-05 in an isolated worktree based on main
`23cf30ef`, then re-validated on main `59998e08` and `b2307fd5` (see below). `.env` and
`.env.production` were copied from main without changing their contents;
payment tests override only the test runtime and temporary webhook signing
secret as needed.

The template's development, build, deployment, types, D1 maintenance,
secret upload, CI, and test setup now use CF. Neither the dependency tree
nor the installed project executables contain Wrangler. See
[CF workflow](./cf-cli.md) for commands and configuration details.

## Main synchronization after payment cleanup

The migration branch merges main `b2307fd5`, which includes PR #43's payment
subscription cleanup and Stripe Checkout iframe support. The provider specs
and shared subscription cleanup helper are preserved as they are on main;
local setup continues to use CF migrations and `.cloudflare/` state.

Re-validated after the merge: frozen-lockfile install, lint, locale parity
(793 keys), unit tests (71 files, 1,029 tests), build, type checking, route
budgets (11 routes), Knip, local E2E (88 passed), production preview smoke
(2 passed), and the production prebuilt deployment dry run. Payment sandbox
suites were not rerun as part of this synchronization.

## Re-validation on current main

On 2026-11-11 the migration was reapplied on main `59998e08` (Vite 8,
bundle budgets, stricter CI, and the production smoke suite), and upgraded
from `cf@1.0.0-beta.12` and `@cloudflare/vite-plugin@2.0.0-beta.sha-52b0dc0e9`
to `cf@1.0.0-beta.30` and `@cloudflare/vite-plugin@2.0.0-beta.v.15`:

- Local D1 commands now exit on their own; the beta.12 process-exit patch
  was removed. A migration, a 2,000-row query, and an invalid SQL statement
  confirmed completion, complete output, and a non-zero exit on failure.
- `cf d1 raw --sql @<file>` replaces the JSON request wrapper for local SQL
  imports. Triggers and string literals containing `;` or `--` were imported
  unchanged.
- Secret uploads use `cf workers secrets bulk --secrets @<file>`, which sends
  the documented `secrets` request field.
- The plugin's `config` hook now receives and returns the complete
  configuration.
- CF still has no D1 export command; the Export API fallback remains.

| Check | Result |
| --- | --- |
| Install and postinstall type generation | Passed; no Wrangler package |
| Lint (`pnpm lint`) | Passed |
| Locale parity (`pnpm locale:check`) | 793 keys matched |
| Unit tests (`pnpm test`) | 70 files, 1,024 tests passed |
| Production build (`pnpm build`) | Passed |
| Type check (`pnpm typecheck`) | Passed |
| Route budgets (`pnpm budget:check`) | 11 routes passed |
| Unused code (`pnpm knip`) | No issues |
| Local Playwright (`pnpm e2e`) | 88 passed |
| Built Worker smoke (`pnpm e2e:production`) | 2 passed |
| Local D1 migration and admin lookup | Passed |
| Payment E2E Vite config with placeholder Stripe keys | Worker started and served `/api/ping` |
| Production prebuilt deployment dry run | Passed |

Remote checks on 2026-11-13 used temporary resources that were deleted
afterward and confirmed absent:

- `pnpm db:sync:local` from a test D1 (all six migrations, 502 users, a value
  containing quotes, `;`, `--`, and a newline) into an isolated local state
  with a stale row and table. The first run failed with `SQLITE_TOOBIG`: CF
  sends `--sql @<file>` as one statement string, and the 154 KB dump exceeded
  the local limit. The import now uses a statement batch. After the fix, the
  data and migration history matched exactly, the stale objects were
  removed, a repeated sync was idempotent, no migrations were pending, and
  no temporary dump remained.
- `pnpm sync-worker-secrets -- --worker <test> --env-file <file>` to a
  minimal test Worker. Five fake secrets (with `=`, a quoted `#`, a
  multi-line value, and Unicode) arrived as `secret_text`; SHA-256 hashes
  reported by the Worker matched every value. A later partial file rotated
  one secret and kept the others, and the secrets survived a redeploy.

Payment sandbox suites and a production deployment were not run; they need
sandbox credentials, webhook forwarding, and a release decision.

## Initial validation evidence

Validated on 2026-10-05 against main `23cf30ef`:

| Check | Result |
| --- | --- |
| Frozen lockfile install and postinstall type generation | Passed |
| Biome and Vitest (`pnpm check`) | 21 files, 148 tests passed |
| TypeScript (`pnpm exec tsc --noEmit`) | Passed |
| Production build (`pnpm build`) | Passed |
| Local Playwright (`pnpm e2e`) | 31 passed |
| Built Worker smoke (`pnpm e2e:production`) | 1 passed, including disabled E2E helper |
| Stripe Test Mode | 7 passed |
| Creem sandbox | 5 passed |
| Waffo sandbox | 4 passed |
| Locale parity | 796 keys matched |
| Production prebuilt deployment dry run | Passed |

Stripe used Stripe CLI forwarding. Creem and Waffo used new, temporary
sandbox webhook endpoints pointing through a temporary Cloudflare tunnel.
Their existing webhook endpoints were not edited. The final Creem/Waffo
runs allowed one Playwright retry but passed every case on the first attempt.
A preceding Creem attempt encountered an external TLS connection failure,
also reproduced outside the Worker. A preceding Waffo attempt encountered
localhost IPv6 connection refusal; the test runner now prefers IPv4 while
preserving the localhost authentication origin and existing Node options.

## Remote evidence and cleanup

Created an independent Worker, D1 database, KV namespace, and R2 bucket
with the test name `tanstarter-cf-migration-20261005-a2e5`. Verified:

- All six D1 migrations, raw queries, and remote admin promotion through CF.
- R2 object and KV key write/read roundtrips.
- Official D1 SQL snapshot export and CF local import, including a repeated
  overwrite and preservation of the migration history and admin user.
- Full template deployment with a secrets file, bulk upload of 33 existing
  environment values, and a subsequent deployment retaining those secrets.
- The CI sequence: build, then `cf deploy --prebuilt --mode production`.
- HTTP 200 for public pages, localized pages, auth session, health,
  sitemap, and robots; browser hydration and pricing interval interaction.
- No configured private credential values embedded in production bundles
  or generated build configuration.

Deleted the test Worker, R2 object and bucket, KV namespace, and D1 database
with CF. Subsequent CF resource lists confirmed that all four resources
were absent. Deleted both temporary payment webhook endpoints and confirmed
absence through their provider APIs; stopped the temporary tunnel.

The production Worker and its resources were not deployed to or migrated.
The remote test used workers.dev and disabled logpush; production custom
domain routing and logpush were preserved in configuration but were not
exercised against the production account resources. Mail, newsletter, OAuth,
and AI providers were not separately certified through live provider calls.

## Remaining compatibility considerations

CF and the required Vite plugin are pinned beta versions. CF requires
Node.js `^22.23.0`, `^24.22.0`, or `>=26.12.0`. D1 snapshot export still
needs the official API fallback, documented in [CF workflow](./cf-cli.md).
Worker source maps are generated and uploaded by default, as on main
(Wrangler 4.151 with plugin 1.64). The beta.12-era plugin did not generate
them; plugin v.15 restores main's behavior.

Local persistence moved to `.cloudflare/state`; existing `.wrangler` data
is retained and ignored, and needs explicit migration if it is still useful.

`tanstarter-cli`, the separate project-initialization CLI, still invokes
Wrangler and writes `wrangler.jsonc`. It must be updated after this
migration is merged, before it initializes projects from this template
revision. It needs to write `cloudflare.config.ts` instead of
`wrangler.jsonc`, and replace its Wrangler commands for authentication,
D1/KV/R2 provisioning and cleanup, Worker deletion, deployment, and Email
Sending/Routing setup with `cf` equivalents. Worker deletion maps to
`cf workers delete <name> --force`. Enabling Email Sending on a domain has no
obvious `cf` equivalent yet and needs investigation. That CLI was not changed as part of
this work.

Detailed command logs and private verification data are kept in the ignored
`.cloudflare/` directory in this worktree. No credentials are included here.
