/**
 * Project-scoped category rules (V1.1 Phase 2). Pure functions: each takes the latest bundle
 * and returns either a new bundle or the very same object when the change is refused.
 * Disabling never removes a category from the calculation input and never touches items.
 */
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import type { ProjectBundle } from "@/lib/projectStore";

export const CATEGORY_IN_USE_MESSAGE = "此分類已有明細，只能停用";

const SYSTEM_CATEGORY_IDS: ReadonlySet<string> = new Set(SYSTEM_CATEGORIES.map((c) => c.id));

/** Missing or damaged data becomes []; only strings are kept, without duplicates. */
export function normalizeDisabledCategoryIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((v): v is string => typeof v === "string"))];
}

export function isSystemCategoryId(categoryId: string): boolean {
  return SYSTEM_CATEGORY_IDS.has(categoryId);
}

function categoryExists(b: ProjectBundle, categoryId: string): boolean {
  return isSystemCategoryId(categoryId) || b.customCategories.some((c) => c.id === categoryId);
}

export function isCategoryDisabled(b: ProjectBundle, categoryId: string): boolean {
  return b.disabledCategoryIds.includes(categoryId);
}

export function isCategoryInUse(b: ProjectBundle, categoryId: string): boolean {
  return b.items.some((i) => i.expenseCategoryId === categoryId);
}

/** New or duplicated items are only allowed in an existing, enabled category. */
export function canAddItemToCategory(b: ProjectBundle, categoryId: string): boolean {
  return categoryExists(b, categoryId) && !isCategoryDisabled(b, categoryId);
}

/** Disable or re-enable a system or custom category of this project. Items are untouched. */
export function setCategoryDisabled(
  b: ProjectBundle,
  categoryId: string,
  disabled: boolean,
): ProjectBundle {
  if (!categoryExists(b, categoryId) || isCategoryDisabled(b, categoryId) === disabled) return b;
  return {
    ...b,
    disabledCategoryIds: disabled
      ? [...b.disabledCategoryIds, categoryId]
      : b.disabledCategoryIds.filter((id) => id !== categoryId),
  };
}

/** Rename keeps the id, so existing items stay linked. System categories cannot be renamed. */
export function renameCustomCategory(
  b: ProjectBundle,
  categoryId: string,
  name: string,
): ProjectBundle {
  const trimmed = name.trim();
  const target = b.customCategories.find((c) => c.id === categoryId);
  if (!target || trimmed === "" || target.name === trimmed) return b;
  return {
    ...b,
    customCategories: b.customCategories.map((c) =>
      c.id === categoryId ? { ...c, name: trimmed } : c,
    ),
  };
}

/**
 * Permanently delete an unused custom category. Refused (same bundle returned) for system or
 * unknown ids and whenever any item still references the category. Items are never changed.
 */
export function removeCustomCategory(b: ProjectBundle, categoryId: string): ProjectBundle {
  if (isSystemCategoryId(categoryId)) return b;
  if (!b.customCategories.some((c) => c.id === categoryId)) return b;
  if (isCategoryInUse(b, categoryId)) return b;
  return {
    ...b,
    customCategories: b.customCategories.filter((c) => c.id !== categoryId),
    disabledCategoryIds: b.disabledCategoryIds.filter((id) => id !== categoryId),
  };
}

/**
 * Disabled ids for a copied project: system ids are kept, custom ids follow the copy's own
 * old→new map, and an id with no counterpart is dropped rather than linked to anything else.
 */
export function remapDisabledCategoryIds(
  ids: readonly string[],
  customCategoryIdMap: ReadonlyMap<string, string>,
): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const next = isSystemCategoryId(id) ? id : customCategoryIdMap.get(id);
    if (next !== undefined && !out.includes(next)) out.push(next);
  }
  return out;
}
