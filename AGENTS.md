# AGENTS.md — Ngulik Digital

## Current scope

Feature freeze. Complete and test existing registration, member access, payment, CMS and Admin workflows; do not add unrelated modules. Follow the latest Owner decisions and [PROJECT_CONTROL.md](PROJECT_CONTROL.md). Historical instructions are not release authority.

## Engineering rules

- Preserve the existing 29-tab STAGING database and deployment identity. Do not create duplicates.
- Use small reviewed changes and regression tests; verify exact main SHA, live deployment and rollback before release.
- Keep credentials server-side. Never expose tokens, customer data or private assets.
- Preserve real payment, credit, commission and audit records. Never fabricate paid status or delete financial history to make tests pass.
- Distinguish source, automated tests, deployed runtime and actual UAT. Do not activate production, paid providers or financial operations without the applicable Owner authorization and verified readiness.
- Keep public catalog and service browsing open; registration is free, and other orders require verified Starter Pack activation.
- Maintain the existing control document instead of adding duplicate operational notes.
