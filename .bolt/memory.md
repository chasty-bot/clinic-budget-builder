# Project memory

## Product intent & audience

- Imported GitHub repo `chasty-bot/clinic-budget-builder` (branch `main`); a clinic budget/starting-cost builder ("Clinic Builder") targeting users planning to open a clinic in Taiwan.
- Core features: financial calculation engine, project data persistence, and test suite.
- Work is phased and verification-gated: completed so far — repo import, financial formula review, data protection architecture review, and inventory of test suites TC01–TC08 and DP01–DP10. Actual test execution is still pending.

## Brand personality & voice

- Communication with the user is in Traditional Chinese; reports are structured, factual, and verification-oriented (labeled sections A–I style), with explicit no-change confirmations.

## Visual design & UX direction

- Built on TanStack Start (despite `package.json` name `tanstack_start_ts`).
- UI organized as workspace panels: `BasicInfoPanel`, `WorkingCapitalPanel`, `ExpenseModulePanel` (under `src/components/` with `projects`, `workspace`, `ui` subdirectories).
- Domain concepts surfaced in UI: clinic system categories (venue, equipment, administration; M3/M4/M5 modules) defined in `src/lib/systemCategories.ts`.

## Decisions, constraints & rationale

- Package manager is **bun**: only `bun.lock` exists (lockfileVersion 1, text format) plus `bunfig.toml` (24h supply-chain protection settings). No `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, or `bun.lockb`. Must not switch package managers.
- `package.json` has no `packageManager` or `engines` field. Environment has Node v22.23.1 and npm 10.9.8, but **bun is not installed** in the workspace — blocking point for frozen install (`bun install --frozen-lockfile`). Installing the bun binary itself is acceptable (tool installation, doesn't touch lockfile/packages) pending user approval.
- User's Phase-3A constraints (binding): frozen install only per existing lockfile; no package version updates, no package.json/lockfile changes, no dependency add/remove, no DB migrations, no business code changes, no GitHub changes. On test failures: never auto-fix, never skip — record errors/file locations, analyze cause, wait for user confirmation.
- Verification scope per package.json scripts: full Vitest run, TypeScript typecheck, ESLint, production build; must actually execute tests (TC01–TC08, DP01–DP10, projectStore existing tests, Phase 1B fix tests, app-routing tests).
- Phase-3A ends at test acceptance; do not proceed to Playwright development or Phase 1C without instruction.
- Key architecture:
  - `src/engine/budgetCalculator.ts` (~482 lines): BigInt fixed-decimal arithmetic, TWD precise accounting, subsidies/funding gap/quote stats.
  - `src/lib/projectStore.ts`: `clinic_builder:v1` storage format with version-based optimistic locking; `projectDraftStore.ts` adds an IndexedDB draft layer; `autosave.ts` handles auto-saving.
  - `src/test/` contains 6 test files (budget calc, data protection, routing, storage).
- Bolt environment blocks local git inspection; verification is done by comparing file hashes with GitHub `main`. Avoid local git operations. `npm ci` is not a fallback (no package-lock.json); `npm install` would violate lockfile constraints.
- Prior ad-hoc attempt to run tests failed due to missing dependencies; no files were left behind.

## Open questions & assumptions

- Assumed `main` is the only/active branch; unverified against user's actual working branch intent.
- Awaiting user decision: switch to Build/execute mode and approval to install the bun binary so frozen install and test acceptance can proceed (options offered: install bun and run frozen install [recommended], or explicitly authorize an npm-based one-off acceptance [not recommended]).
- No DB or migrations exist yet; no changes made to source, package.json, lockfile, GitHub, or DB as of Phase-3A pre-check.