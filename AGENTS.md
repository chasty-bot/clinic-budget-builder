# Clinic Builder

- `src/types/budget.ts` and `src/engine/budgetCalculator.ts` are user-supplied; only type-level strictness fixes allowed. Why: they are the source of truth for calculations.
- `useProjectWorkspaceState` (src/hooks/use-project-workspace.ts) is the single call site of `calculateProjectBudget()`; panels read `budget` from `WorkspaceContext`. Why: no ad-hoc amount math in UI.
- Persistence goes through `ProjectRepository` (src/lib/projectStore.ts), localStorage keys `clinic_builder:v1:*` with `schemaVersion`; swap implementation for Supabase in Phase 1D. Why: storage-agnostic UI.
- System categories live in `src/lib/systemCategories.ts` (ids `sys-<code>`), mirroring the seed SQL; bundles store only custom categories. Why: system categories are never copied per project.
- Workspace tab is URL state (`?tab=`) on `/projects/$projectId`. Why: shareable/back-button friendly.
- Autosave goes through `AutosaveQueue` (src/lib/autosave.ts), keyed by project id and flushed on project switch, unmount and pagehide. Why: edits from one project must never be lost or written into another.
- Form rules live in `src/lib/validation.ts`; invalid basic-info values are kept in the field and never passed to `update()`. Why: illegal data must not reach storage.
