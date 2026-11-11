# Cloudflare CLI workflow

The project uses CF with the Cloudflare Vite plugin. There is no Wrangler
package, configuration file, or command in the active workflow. Node.js 22
or newer is required.

## Versions and configuration

The migration pins `cf@1.0.0-beta.12` and
`@cloudflare/vite-plugin@2.0.0-beta.sha-52b0dc0e9`. Both are beta versions;
upgrade them together and repeat the local and isolated remote checks below.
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
| Update an existing Worker's secrets | `pnpm sync-worker-secrets` |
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

## Beta compatibility fixes

CF beta.12 leaves runtime watchers active after a local D1 command completes,
which otherwise prevents migration scripts and Playwright startup from
finishing. `pnpm-workspace.yaml` applies the tracked patch in
`patches/cf@1.0.0-beta.12.patch`: once the CLI's awaited command completes,
flush output and exit with the existing exit code. Development remains alive
until stopped. Local migration, a 2,000-row JSON query, and an invalid SQL
command verify completion, complete output, and failure propagation.
Remove the patch only after those checks pass with an upstream release.

CF beta.12 does not expose a D1 snapshot export command. The sync script calls
the official [D1 Export API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/)
with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, polls for the export,
and downloads SQL without forwarding API credentials to the signed download
URL. Queries and local imports use CF. Temporary dumps are private and are
removed on success or failure unless `--keep-dump` was requested.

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
