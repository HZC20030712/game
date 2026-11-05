# Unused-code checks in a reusable template

Run `pnpm knip` to inspect unused files, dependencies, exports, and types. A
reusable template intentionally exposes some capabilities that its demo does not
consume. Keep those exceptions explicit; do not disable an entire issue category
or treat every reported export as a defect.

## Optional development entry

`src/integrations/devtools.tsx` is an explicit Knip entry for the optional Router,
Query, and Tailwind breakpoint tools. It is not mounted in the current root
layout. Adding a Knip entry only tells the analyzer to follow its imports; it does
not add the tools to the application bundle or enable them at runtime.

This keeps its two child modules and three TanStack devtools dependencies in the
analysis graph without blanket file or dependency ignores. Applications that use
the tools should lazy-load the entry behind `import.meta.env.DEV`. Applications
that do not want this optional capability can remove the entry, modules, and
associated dependencies together.

## Documented extension APIs

Use a symbol-level `@public` annotation for an intentionally exported template
API that has a documented purpose but no demo caller. The following are retained:

| Symbol | Purpose and documentation |
| --- | --- |
| `getCacheProvider` | Direct provider access, documented in [Cache](../cache.md) |
| `deleteCacheByPrefix` | Bulk cache invalidation, documented in [Cache](../cache.md) |
| `ApiKey` | Inferred schema type for downstream consumers, documented in [Database](../db.md) |

Knip understands `@public`; no global tag exclusion is needed. New unused symbols
in those files remain reportable unless separately justified. Existing exclusions
for generated UI components and other template module APIs remain in `knip.json`.

Helpers used only inside their defining module should normally remain private.
For example, account-deletion internals, token-format detection, locale-file
lookup, the Waffo portal URL constant, and the runtime-diagnostic issue type do
not need exports merely to work internally. Removing an unnecessary `export`
keeps the implementation without enlarging the template's public API.

## Security audit remains separate

These exceptions concern unused-code analysis only. They do not suppress any
`pnpm audit --prod` advisories or establish that a dependency is safe. Review an
advisory against the installed version, dependency path, enabled plugin, and
runtime. Dependencies declared for tooling may also appear in the production
package graph. A clean Knip report does not close dependency-security findings.
