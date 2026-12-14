# Project memory

## Product intent & audience

- Imported GitHub repo `chasty-bot/clinic-budget-builder` (branch `main`); a clinic budget/starting-cost builder ("Clinic Builder") targeting users planning to open a clinic in Taiwan.
- Core features: financial calculation engine, project data persistence, and test suite.
- As of first session: import integrity verification only — no development yet; awaiting user confirmation before next steps.

## Brand personality & voice

- Communication with the user is in Traditional Chinese; reports are structured, factual, and verification-oriented (labeled sections A–E style).

## Visual design & UX direction

- Built on TanStack Start (despite `package.json` name `tanstack_start_ts`), not a blank Vite template.
- UI organized as workspace panels: `BasicInfoPanel`, `WorkingCapitalPanel`, `ExpenseModulePanel` (under `src/components/` with `projects`, `workspace`, `ui` subdirectories).
- Domain concepts surfaced in UI: clinic system categories (venue, equipment, administration; M3/M4/M5 modules) defined in `src/lib/systemCategories.ts`.

## Decisions, constraints & rationale

- Repo confirmed complete: root files, `package.json`, and `src` structure match GitHub `main` byte-for-byte; import incomplete? No.
- `package.json` project name is `tanstack_start_ts` (do not assume a clinic-themed name from repo title).
- Key architecture:
  - `src/engine/budgetCalculator.ts` (~482 lines): BigInt fixed-decimal arithmetic, TWD precise accounting, subsidies/funding gap/quote stats.
  - `src/lib/projectStore.ts`: `clinic_builder:v1` storage format with version-based optimistic locking; `projectDraftStore.ts` adds an IndexedDB draft layer; `autosave.ts` handles auto-saving.
  - `src/test/` contains 6 test files (budget calc, data protection, routing, storage).
- Bolt environment blocks local git inspection; branch/identity verification is done by comparing file hashes with GitHub `main`. Avoid attempting local git operations in this workspace.

## Open questions & assumptions

- Assumed `main` is the only/active branch (GitHub showed only `main`); unverified against user's actual working branch intent.
- Next steps and whether user wants setup (install, migrations) remain pending user confirmation; no DB or migrations exist yet.