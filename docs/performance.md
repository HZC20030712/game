# Bundle analysis and route budgets

## Commands

```bash
pnpm build:analyze
```

Runs the normal production build with a client-only visualizer. Open
`.output/analyze/client.html` to inspect module sizes and import relationships.
The report includes gzip and Brotli estimates. It is generated locally, outside
the CF Build Output assets directory, so it is not deployed with the application. The visualizer is a
development dependency and only runs when `ANALYZE=true`.

```bash
pnpm build:budget
```

Builds the application and checks the route budgets in `bundle-budget.json`.
This is an opt-in command for performance work. Normal builds, `pnpm check`,
and the deployment workflow do not run budget checks. An exceeded limit, a
missing configured route/import, an invalid configuration, or a missing build
asset fails this command.

```bash
pnpm budget:check
```

Checks the existing build without rebuilding. Use this after `build:analyze`, or
when adjusting limits. Results and the counted asset filenames are written to
`.output/analyze/route-budgets.json`. Always rebuild after source, dependency or
build-configuration changes; this command does not detect stale build output.

## Content compilation and delivery

Content Collections compiles blog posts, legal pages, and changelog releases to
HTML during `pnpm content:build` and Vite builds. Development content watching
uses the same transforms. The renderer in `scripts/lib/markdown.ts` preserves
GFM, heading anchors, and raw HTML from trusted repository content. Do not use
this trusted-content pipeline for untrusted user submissions.

Generated documents contain compiled HTML rather than the source Markdown.
Server-only collection helpers are consumed by the GET server functions in
`src/api/content.ts`: blog lists return paginated summaries, details return one
document and its available locales, and the changelog returns published releases
for the requested locale. Route loaders pass the locale explicitly. Initial SSR
and subsequent client navigation use the same queries; no Markdown parser runs
in the Worker or browser. Navigation uses a filename-only glob so it does not
emit raw Markdown chunks.

When changing this boundary, verify both the client module graph and responses.
Bundle budgets do not measure HTML or server-function payloads. The browser still
receives the compiled HTML needed to display the selected content.

## Measurement

Vite emits the client manifest at
`.cloudflare/output/v0/workers/default/assets/.vite/manifest.json`. `public/.assetsignore`
excludes `.vite/` from the deployed static assets, so the manifest is only
available to local tooling. Each configured route counts:

- The client entry and its static imports (including the root route).
- All emitted splits for the route's listed source files, including explicitly
  listed parent layouts.
- Their transitive static imports and referenced CSS, including CSS referenced
  through Vite's `assets` field.

Files are deduplicated per route. Each file is compressed separately with gzip
level 9; the budget is the sum of those bytes, with 1 KiB = 1,024 bytes. JS and CSS
have separate limits. Shared assets count toward every route's cold-load budget,
but are never counted twice within one route.

This is a **static route resource budget**, not a full network waterfall or a
Core Web Vitals measurement. It excludes images, fonts, HTML, API responses,
third-party scripts and arbitrary runtime dynamic imports, including dynamically
loaded article content and interaction-only code. It does not recursively count
all dynamic imports: doing so would charge every page for every other route.
Locale variants share the configured route graph. Protected routes measure the
page's assets, not the guest redirect. The visualizer's per-module estimates can
differ from whole-file gzip sizes used by the budget check.

## Updating budgets

Initial limits use the production build on 2026-11-04 plus roughly 5–6% headroom,
rounded upward. They are regression limits, not a claim that current performance
is ideal. For example, the baseline homepage uses about 445.8 KiB of JS gzip;
its limit is 470 KiB. Dashboard uses about 563.3 KiB, with a 595 KiB limit. The
shared CSS baseline is about 33.3 KiB, with a 35 KiB limit.

The initial configuration covers 11 representative routes. Add a route by
listing its source file and any split parent layouts in `sources`, then measure
it with the same production configuration used for deployment. A source that
no longer has its own manifest entry requires reviewing the mapping; the check
fails rather than silently assuming it is included in the entry.

When a check fails, inspect the report before changing the limit. Reduce the
budget after an optimization so the improvement stays protected. Raise a limit
only for an intentional increase with a documented reason; do not automatically
rewrite limits from each build. Keep build environment variables consistent
when comparing results, since enabled integrations can affect the output.
