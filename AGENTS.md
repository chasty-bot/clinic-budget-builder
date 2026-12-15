# Clinic Builder

- `src/types/budget.ts` and `src/engine/budgetCalculator.ts` are user-supplied; change them only with explicit owner authorization (B/C formulas and isFilled were authorized). Why: they are the source of truth for calculations.
- `useProjectWorkspaceState` (src/hooks/use-project-workspace.ts) is the single call site of `calculateProjectBudget()`; panels read `budget` from `WorkspaceContext`. Why: no ad-hoc amount math in UI.
- Persistence goes through `ProjectRepository` (src/lib/projectStore.ts), localStorage keys `clinic_builder:v1:*` with `schemaVersion`; swap implementation for Supabase in Phase 1D. Why: storage-agnostic UI.
- System categories live in `src/lib/systemCategories.ts` (ids `sys-<code>`), mirroring the seed SQL; bundles store only custom categories. Why: system categories are never copied per project.
- Workspace tab is URL state (`?tab=`) on `/projects/$projectId`. Why: shareable/back-button friendly.
- Autosave goes through the app-wide `getAutosaveQueue()` singleton (src/lib/autosave.ts), keyed by project id; failed/conflicting bundles stay pending; beforeunload only warns, pagehide flushes. Why: edits must never be lost or written into another project.
- Every formal write (save, autosave, create, duplicate, save-as-copy, status change, delete) goes through `commitProject`/`deleteProjectLocked`: Web Lock per project id, re-read version, write only if baseVersion === currentVersion. No Web Locks = fail closed; never a localStorage lease lock; `saveProject` is unlocked and only for test seeding. Why: cross-tab writes must not silently overwrite newer data.
- IndexedDB (src/lib/projectDraftStore.ts) is the local draft layer only; results settle on transaction oncomplete/onabort; recovery arbitration compares draftVersion vs persisted version, never updatedAt. Why: crash protection without a second formal store.
- Form rules live in `src/lib/validation.ts`; invalid basic-info values are kept in the field and never passed to `update()`. Why: illegal data must not reach storage.
- The budget `useMemo` depends only on `settings`, `items`, `fundingSources` and `categories` (locals read from bundle), never the whole bundle. Why: name/notes edits must not recompute the budget (test WS01).
- shadcn/ui files silence `react-refresh/only-export-components` with per-line `eslint-disable-next-line` comments; never disable the rule globally. Why: minimal, local lint exceptions.
- Lint must stay at 0 errors / 0 warnings; Prettier-format a file in the same change that edits it. Why: Phase 1B acceptance baseline.
