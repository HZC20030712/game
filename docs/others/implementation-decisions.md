# Accepted Implementation Decisions

This document records the scope and tradeoffs explicitly accepted by the maintainer during the code audit. Agents should read it before proposing optimizations, fixes, or refactors, so accepted behavior is not repeatedly reported as a defect to fix.

These decisions apply only to the specific areas below. They do not exempt other defects in the same modules from being fixed. If requirements, deployment conditions, or business constraints change, explain what changed and revisit the decision with the maintainer. Until then, preserve the existing policy.

Confirmed on: 2026-11-04.

Historical context: [2026-11-03 audit](../archive/project-audit-2026-11-03.md).
The archived report describes its original baseline; the decisions below govern
which recommendations remain in scope.

## No migration of existing customers or subscriptions between payment providers

Maintainer decision, translated: **"Payment provider migration is out of scope."**

- The current configuration selects one payment provider. Migration of existing customers and subscriptions between providers is not implemented.
- Keep the current model: `payment` has no provider field, and `user` has a single `customerId`.
- Do not add database fields, compatibility layers, automatic mappings, or bulk migration workflows for provider migration.
- Changing the provider configuration does not migrate external customers or existing subscriptions. Supporting a provider migration while operating existing subscriptions would be a new business requirement.
- This decision does not prevent fixes to overdue subscription recovery, webhook idempotency, or missing build configuration for the selected provider.

## Preserve the existing session cookie cache policy

Audit finding: session cookies are cached for one hour, and some custom admin APIs and file endpoints read cached sessions. After a ban, session revocation, or role downgrade, an old cookie may continue to reflect the previous state for a period of time.

Maintainer decision, translated: **"Ignore this issue."**

- Do not disable the cookie cache on sensitive endpoints or introduce a shared layer for querying current session and user state as part of this audit.
- Do not add old-cookie regression tests for that proposed policy change in this round.
- This decision concerns the delay in applying those state changes. It does not remove existing authentication, role, or file ownership checks, and it does not require removing database checks already used by other flows.
- Reporting success when an admin ban or unban operation returns an error is a separate defect and remains in scope for repair.

## Keep AI calls available as a public demo

The audit proposed authentication, entitlement checks, atomic quota reservation, concurrency limits, IP/user rate limits, and an overall budget for paid AI calls such as image, speech, and text generation.

Maintainer decision, translated: **"Ignore this issue; this behavior is intentional."**

- Keep the current AI features available as a public demo. Do not add login or payment requirements as part of this audit.
- Do not introduce quota ledgers, reservation/settlement mechanisms, rate limiting, concurrency quotas, or an overall budget system in this round.
- Once service credentials are configured, public requests can incur external service charges. The current design does not enforce application-level usage quotas.
- If the demo later becomes a commercial metered feature or requires spending limits, define those product requirements separately. Do not repeatedly report its current public access as a defect to fix.

## Keep bundle analysis and size budgets manual

The maintainer has confirmed that bundle analysis and route size budgets are checks to run manually when needed.

- Normal `pnpm build`, `pnpm check`, and deployment workflows must not run bundle budget checks.
- Keep separate analysis and budget commands for the maintainer to run explicitly.
- This restriction applies only to bundle size budgets. It does not prevent production builds from validating required product/price configuration for the enabled payment provider.

## Defer additional avatar lifecycle cleanup

Confirmed on: 2026-11-05.

The remaining audit recommendation proposed deleting replaced avatar objects and adding further orphan-file reclamation.

Maintainer decision, translated: **"Ignore this issue."**

- Do not add avatar replacement cleanup or additional orphan reclamation as part of this audit.
- Preserve the existing file ownership checks.
- This decision accepts the remaining cleanup limitation; it does not exempt unauthorized file access from repair.

## Do not enforce per-user storage quotas

Confirmed on: 2026-11-07.

Maintainer decision, translated: **"Remove this limit and its code; we do not enforce it."**

- Do not add per-user file-count or total-byte quotas (the former `maxFilesPerUser` / `maxBytesPerUser`) for public or private uploads.
- Keep the per-file `maxFileSize` limit, file type checks, upload ownership records, and owner-only deletion.
- Unbounded per-user storage usage is an accepted template choice, not a defect. Projects that need quotas should add them to fit their own billing and plans.

## Accept anonymous newsletter subscriptions

Confirmed on: 2026-11-05.

Maintainer decision, translated: **"Ignore this issue; this is intentional. Anonymous subscriptions are accepted."**

- Keep the public newsletter subscription flow available without authentication.
- Do not add authentication, double opt-in, rate limiting, or changes to the re-subscription policy as part of this audit recommendation.
- Preserve the verified-email gate for automatic subscriptions after signup. That authenticated signup flow is separate from the public newsletter form.
- Revisit subscription restrictions only if product requirements change; anonymous access alone is not a defect to fix.

## Keep Dashboard data as a demonstration

Confirmed on: 2026-11-05.

Maintainer decision, translated: **"The Dashboard uses demonstration data for the demo website. Some limitations are acceptable; this is intentional."**

- Keep Dashboard sample metrics, charts, and records as demonstration data. Do not replace them with real business queries or invent analytics requirements as part of this audit.
- The absence of a live business data source is not an outstanding defect. Further Dashboard behavior should follow explicit product requirements.
- This decision does not exempt unrelated authentication, authorization, or runtime failures in the Dashboard from investigation.

## Keep release checks manual; do not add PR automation

Confirmed on: 2026-11-05.

Maintainer decision, translated: **"Skip this item too. Keep manual execution; do not add automatic PR checks."**

- Keep the existing check, build, test, and migration-validation commands available for manual execution.
- Do not add a `pull_request` workflow, required PR status checks, or merge gates for the audit's C3 recommendation.
- Preserve existing deployment automation; this decision does not request its removal or expansion.
- The absence of automatic PR checks is an accepted workflow choice, not an outstanding audit fix. Revisit it only if the maintainer changes this requirement.

## Review unused code against the template's extension surface

Knip policy and the rationale for retained optional development tools and documented public APIs are recorded in [Unused-code checks](./code-hygiene.md). Read that inventory before treating intentionally unconsumed template capabilities as dead code. These exceptions do not suppress dependency-security advisories.
