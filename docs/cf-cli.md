# Cloudflare CLI workflow

The project uses CF with the Cloudflare Vite plugin. There is no Wrangler
package, configuration file, or command in the active workflow. CF requires
Node.js `^22.23.0`, `^24.22.0`, or `>=26.12.0`.

## Versions and configuration

The project pins `cf@1.0.0-beta.30` and
`@cloudflare/vite-plugin@2.0.0-beta.v.15`, which share the same
`@cloudflare/config` and Miniflare versions. Both are beta versions; upgrade
them together and repeat the local and isolated remote checks below.
See the official [migration guide](https://developers.cloudflare.com/cf/wrangler/migrate/)
and [CI guide](https://developers.cloudflare.com/cf/ci/).

`cloudflare.config.ts` defines the existing Worker name, custom domain,
compatibility settings, and D1/R2/KV bindings. Resource IDs and environment
variable names retain their existing meanings.

`VITE_BASE_URL` and `BETTER_AUTH_SECRET` are required Worker secrets.
Optional integrations are uploaded as secrets when configured; they are not
all declared as required secrets. This lets a deployment omit credentials
for providers it does not enable. The Vite plugin injects configured optional
values into local development only; production builds do not turn those
credentials into text bindings.

## Commands

| Task | Command |
| --- | --- |
| Develop | `pnpm dev` |
| Build | `pnpm build` |
| Deploy | `pnpm run deploy` |
| First deploy with a secret file | `pnpm run deploy --secrets-file .env.production` |
| Deploy an existing build | `pnpm exec cf deploy --prebuilt --mode production` |
| Validate without uploading | `pnpm exec cf deploy --prebuilt --mode production --dry-run` |
| Generate Worker types | `pnpm cf-typegen` |
| Update an existing Worker's secrets | `pnpm sync-worker-secrets` (`--worker`, `--env-file` to override) |
| Migrate local D1 | `pnpm db:migrate:local` |
| Migrate remote D1 | `pnpm db:migrate:remote` |
| Promote an admin | `pnpm db:admin:local <email>` / `pnpm db:admin:remote <email>` |
| Overwrite local D1 from remote | `pnpm db:sync:local` |

D1 commands use database UUIDs. Migration scripts supply
`--dir src/db/migrations`. CF defaults to remote D1; local operations explicitly
pass `--local --persist-to .cloudflare/state`.

Build Output is written to `.cloudflare/output/v0/`, with generated Worker
types in `.cloudflare/types/index.d.ts`. These directories are ignored.
Local development and Drizzle Studio share `.cloudflare/state`; each E2E
suite uses a separate `.cloudflare/e2e-*` directory. Existing local state in
`.wrangler/` is retained and ignored, but is not automatically imported into
CF's new state directory. Initialize the new local database with migrations,
or explicitly use the remote-to-local sync workflow when needed.

## Static asset exclusions

`public/.assetsignore` uses `.gitignore` syntax. Vite copies it to the root of
the assets directory, where `cf deploy` and local preview read it. It keeps
Vite build metadata (`.vite/`, including the client manifest) and operating
system metadata such as `.DS_Store`, `._*`, `Thumbs.db`, and `desktop.ini` out
of the public assets. Add any other file under `public/` that must not be
served. Server source maps are built outside the assets directory and are
never public.

## Remaining beta gap

CF beta.30 still has no D1 snapshot export command. The sync script calls
the official [D1 Export API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/)
with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, polls for the export,
and downloads SQL without forwarding API credentials to the signed download
URL. Queries and local imports use CF. Local D1 rejects SQL longer than
about 100 KB in one request, so the dump is split into statements and sent
with `cf d1 raw --batch @<file>`; the batch runs in one transaction with
deferred foreign keys, and a failure rolls the whole import back. Temporary dumps are private and are removed on
success or failure unless `--keep-dump` was requested. Replace the fallback
when CF provides an export command.

Earlier betas left runtime watchers active after local D1 commands and
needed a local patch to exit. Beta.30 exits on its own, so the patch was
removed.

Secret uploads write a private temporary JSON map and pass it with
`cf workers secrets bulk --secrets @<file>`; the command does not read `.env`
files directly. The upload is a merge: keys in the file are created or
updated, and other existing secrets are kept. By default the script reads
`.env.production` and targets the Worker in `cloudflare.config.ts`; pass
`--worker <name>` and `--env-file <path>` to target another Worker, for
example a test Worker:

```bash
pnpm sync-worker-secrets -- --worker <test-worker> --env-file <path>
```

## Verification

Run `pnpm check`, `pnpm build`, `pnpm e2e`, and `pnpm e2e:production` for the
local workflow. Payment suites use `pnpm e2e:stripe`, `pnpm e2e:creem`, and
`pnpm e2e:waffo`; they require their sandbox credentials and live webhook
forwarding as documented in each suite's README.

For a remote migration check, use a separate Worker, D1 database, R2 bucket,
and KV namespace. Exercise creation, migration, query, object/key roundtrips,
secret bulk upload, deployment, and remote-to-local sync. Delete the test
Worker, empty the R2 bucket before deleting it, then delete the namespace and
database. Confirm resource absence after deletion.
