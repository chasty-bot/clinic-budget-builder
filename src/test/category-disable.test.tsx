/** CD01–CD14: V1.1 Phase 2 project-scoped category disabling and safe deletion. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ExpenseModulePanel } from "@/components/workspace/ExpenseModulePanel";
import {
  useProjectWorkspaceState,
  WorkspaceContext,
  type Workspace,
} from "@/hooks/use-project-workspace";
import {
  canAddItemToCategory,
  CATEGORY_IN_USE_MESSAGE,
  normalizeDisabledCategoryIds,
  removeCustomCategory,
  renameCustomCategory,
  setCategoryDisabled,
} from "@/lib/categoryRules";
import { putDraft, resetDraftDbForTests } from "@/lib/projectDraftStore";
import {
  commitProject,
  createProjectBundle,
  duplicateProjectBundle,
  getProjectRepository,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import type { BudgetItem, ExpenseCategory } from "@/types/budget";

// jsdom lacks these; the item menu (Radix) needs them to open.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => {};

const base = { clinicName: "C", specialtyName: "牙科" };
const SYS = SYSTEM_CATEGORIES.find((c) => c.moduleGroup === "M3_space" && c.name === "裝潢工程")!;
const SYS_EMPTY = SYSTEM_CATEGORIES.find(
  (c) => c.moduleGroup === "M3_space" && c.name === "空調工程",
)!;

const customCat = (b: ProjectBundle, id: string, name: string): ExpenseCategory => ({
  id,
  clinicProjectId: b.project.id,
  moduleGroup: "M3_space",
  code: "CUSTOM_TEST",
  name,
  defaultFundingNature: "one_time",
  sortOrder: 1000,
  isSystem: false,
});
const item = (b: ProjectBundle, id: string, categoryId: string, unitPrice: number): BudgetItem => ({
  id,
  clinicProjectId: b.project.id,
  expenseCategoryId: categoryId,
  moduleGroup: "M3_space",
  itemName: `項目 ${id}`,
  fundingNature: "one_time",
  quoteStatus: "estimated",
  quantity: 2,
  unit: "式",
  unitPrice,
  brand: null,
  model: null,
  spec: null,
  supplier: null,
  notes: null,
  sortOrder: 10,
});

/** A project with a used system category, a used custom category and an unused custom one. */
function seeded(): ProjectBundle {
  const b = createProjectBundle(base);
  b.customCategories = [customCat(b, "cus-used", "自訂已用"), customCat(b, "cus-free", "自訂未用")];
  b.items = [item(b, "i-sys", SYS.id, 50000), item(b, "i-cus", "cus-used", 30000)];
  b.settings = { ...b.settings, monthlyWorkingCapital: 100000 };
  return b;
}

let ws: Workspace | null = null;
function Harness({ id }: { id: string }) {
  const { workspace } = useProjectWorkspaceState(id);
  ws = workspace;
  if (!workspace) return null;
  return (
    <WorkspaceContext.Provider value={workspace}>
      <ExpenseModulePanel moduleGroup="M3_space" />
    </WorkspaceContext.Provider>
  );
}
async function open(b = seeded()) {
  await commitProject(b, 0);
  render(<Harness id={b.project.id} />);
  await waitFor(() => expect(ws).not.toBeNull());
  return b;
}
const card = (categoryId: string) =>
  screen
    .getAllByTestId("category-card")
    .find((el) => el.getAttribute("data-category-id") === categoryId)!;
const totals = () => ({
  A: ws!.budget.oneTimeStartupCost,
  S: ws!.preOpeningSubtotal,
  B: ws!.budget.preOpeningCapitalRequired,
  C: ws!.budget.recommendedTotalFunding,
  contingency: ws!.budget.contingencyAmount,
  byCategory: ws!.budget.byCategory,
  byModule: ws!.budget.byModule,
});

beforeEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  resetDraftDbForTests();
  ws = null;
});

describe("category disabling data model", () => {
  it("CD01 legacy bundles without the field, or with a damaged one, normalize to strings without duplicates", () => {
    expect(normalizeDisabledCategoryIds(undefined)).toEqual([]);
    expect(normalizeDisabledCategoryIds(null)).toEqual([]);
    expect(normalizeDisabledCategoryIds("sys-x")).toEqual([]);
    expect(normalizeDisabledCategoryIds({ 0: "a" })).toEqual([]);
    expect(normalizeDisabledCategoryIds(["a", 1, null, "b", "a", { id: "c" }])).toEqual(["a", "b"]);

    const b = seeded();
    const legacy: Partial<ProjectBundle> = { ...b };
    delete legacy.disabledCategoryIds;
    localStorage.setItem(projectKey(b.project.id), JSON.stringify(legacy));
    expect(getProjectRepository().getProject(b.project.id)?.disabledCategoryIds).toEqual([]);

    localStorage.setItem(
      projectKey(b.project.id),
      JSON.stringify({ ...b, disabledCategoryIds: [SYS.id, 7, SYS.id] }),
    );
    const read = getProjectRepository().getProject(b.project.id)!;
    expect(read.disabledCategoryIds).toEqual([SYS.id]);
    expect(read.items).toHaveLength(2);
  });

  it("CD02 a new project starts with no disabled categories", () => {
    expect(createProjectBundle(base).disabledCategoryIds).toEqual([]);
  });

  it("CD03 a system category can be disabled and re-enabled without affecting another project", async () => {
    const a = seeded();
    const other = seeded();
    await commitProject(a, 0);
    await commitProject(other, 0);
    const disabled = setCategoryDisabled(a, SYS.id, true);
    expect(disabled.disabledCategoryIds).toEqual([SYS.id]);
    expect(disabled.items).toBe(a.items);
    expect((await commitProject(disabled, 1)).status).toBe("success");

    const repo = getProjectRepository();
    expect(repo.getProject(a.project.id)?.disabledCategoryIds).toEqual([SYS.id]);
    expect(repo.getProject(other.project.id)?.disabledCategoryIds).toEqual([]);
    expect(SYSTEM_CATEGORIES.some((c) => c.id === SYS.id)).toBe(true);

    expect(setCategoryDisabled(disabled, SYS.id, false).disabledCategoryIds).toEqual([]);
    expect(setCategoryDisabled(a, "no-such-category", true)).toBe(a);
    // System categories can never be permanently deleted or renamed.
    expect(removeCustomCategory(disabled, SYS.id)).toBe(disabled);
    expect(removeCustomCategory(a, SYS_EMPTY.id)).toBe(a);
    expect(renameCustomCategory(a, SYS.id, "改名")).toBe(a);
  });

  it("CD04 a custom category can be disabled, re-enabled and renamed while keeping its id", () => {
    const a = seeded();
    const off = setCategoryDisabled(a, "cus-used", true);
    expect(off.disabledCategoryIds).toEqual(["cus-used"]);
    expect(canAddItemToCategory(off, "cus-used")).toBe(false);
    const renamed = renameCustomCategory(off, "cus-used", "  新名稱 ");
    expect(renamed.customCategories.map((c) => [c.id, c.name])).toEqual([
      ["cus-used", "新名稱"],
      ["cus-free", "自訂未用"],
    ]);
    expect(renamed.items).toBe(a.items);
    expect(renamed.disabledCategoryIds).toEqual(["cus-used"]);
    expect(renameCustomCategory(a, "cus-used", "   ")).toBe(a);
    const on = setCategoryDisabled(renamed, "cus-used", false);
    expect(on.disabledCategoryIds).toEqual([]);
    expect(canAddItemToCategory(on, "cus-used")).toBe(true);
  });

  it("CD05 a custom category that has items cannot be deleted and nothing changes", () => {
    const a = setCategoryDisabled(seeded(), "cus-used", true);
    const snapshot = JSON.stringify(a);
    const next = removeCustomCategory(a, "cus-used");
    expect(next).toBe(a);
    expect(JSON.stringify(next)).toBe(snapshot);
  });

  it("CD06 an unused custom category is deleted, its disabled id removed and items kept", () => {
    const a = setCategoryDisabled(setCategoryDisabled(seeded(), "cus-free", true), SYS.id, true);
    const next = removeCustomCategory(a, "cus-free");
    expect(next.customCategories.map((c) => c.id)).toEqual(["cus-used"]);
    expect(next.disabledCategoryIds).toEqual([SYS.id]);
    expect(next.items).toBe(a.items);
  });

  it("CD14 a system id is never deleted even when damaged data lists it as a custom category", () => {
    const b = createProjectBundle(base);
    const damaged: ProjectBundle = {
      ...b,
      customCategories: [
        customCat(b, SYS.id, "異常重複的系統分類"),
        customCat(b, "cus-other", "其他自訂分類"),
      ],
      disabledCategoryIds: [SYS.id, "cus-other"],
      items: [item(b, "i-other", "cus-other", 30000)],
    };
    expect(damaged.customCategories.some((c) => c.id === SYS.id)).toBe(true);
    expect(damaged.items.some((i) => i.expenseCategoryId === SYS.id)).toBe(false);
    const customCategories = damaged.customCategories;
    const disabledCategoryIds = damaged.disabledCategoryIds;
    const items = damaged.items;

    const next = removeCustomCategory(damaged, SYS.id);
    expect(next).toBe(damaged);
    expect(next.customCategories).toBe(customCategories);
    expect(next.disabledCategoryIds).toBe(disabledCategoryIds);
    expect(next.items).toBe(items);
    expect(next.customCategories).toEqual(customCategories);
    expect(next.disabledCategoryIds).toEqual([SYS.id, "cus-other"]);
    expect(next.items).toEqual(items);
  });

  it("CD09 duplicating remaps disabled custom ids, keeps system ids and drops unknown ids", () => {
    const src: ProjectBundle = {
      ...seeded(),
      disabledCategoryIds: [SYS.id, "cus-used", "ghost-id", "cus-free"],
    };
    const copy = duplicateProjectBundle(src);
    const newUsed = copy.customCategories.find((c) => c.name === "自訂已用")!.id;
    const newFree = copy.customCategories.find((c) => c.name === "自訂未用")!.id;
    expect(newUsed).not.toBe("cus-used");
    expect(newFree).not.toBe("cus-free");
    expect(copy.disabledCategoryIds).toEqual([SYS.id, newUsed, newFree]);
    expect(copy.items.map((i) => i.expenseCategoryId)).toEqual([SYS.id, newUsed]);
    const serialized = JSON.stringify(copy);
    for (const old of ["cus-used", "cus-free", "ghost-id", src.project.id])
      expect(serialized).not.toContain(old);
    // the source is untouched
    expect(src.disabledCategoryIds).toEqual([SYS.id, "cus-used", "ghost-id", "cus-free"]);
  });
});

describe("category disabling in the workspace", () => {
  it("CD07 delete re-checks the latest bundle: an item added after the screen was drawn blocks it", async () => {
    await open();
    // The category is unused on screen, so delete asks for confirmation; an item arrives meanwhile.
    vi.spyOn(window, "confirm").mockImplementation((message) => {
      expect(message).not.toMatch(/明細/);
      act(() =>
        ws!.update((b) => ({ ...b, items: [...b.items, item(b, "i-late", "cus-free", 1000)] })),
      );
      return true;
    });
    fireEvent.click(screen.getByRole("button", { name: "刪除分類 自訂未用" }));
    expect(ws!.bundle.customCategories.map((c) => c.id)).toEqual(["cus-used", "cus-free"]);
    expect(ws!.bundle.items.map((i) => i.id)).toEqual(["i-sys", "i-cus", "i-late"]);
    expect(within(card("cus-free")).getByRole("alert")).toHaveTextContent(CATEGORY_IN_USE_MESSAGE);
  });

  it("CD08 a used custom category shows the notice without any confirmation; unused one is deleted", async () => {
    await open();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "刪除分類 自訂已用" }));
    expect(confirm).not.toHaveBeenCalled();
    expect(within(card("cus-used")).getByRole("alert")).toHaveTextContent(CATEGORY_IN_USE_MESSAGE);
    expect(ws!.bundle.items).toHaveLength(2);

    act(() => ws!.update((b) => setCategoryDisabled(b, "cus-free", true)));
    fireEvent.click(screen.getByRole("button", { name: "刪除分類 自訂未用" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(ws!.bundle.customCategories.map((c) => c.id)).toEqual(["cus-used"]);
    expect(ws!.bundle.disabledCategoryIds).toEqual([]);
    expect(ws!.bundle.items.map((i) => i.id)).toEqual(["i-sys", "i-cus"]);
    // system categories never offer permanent deletion
    expect(screen.queryByRole("button", { name: `刪除分類 ${SYS.name}` })).toBeNull();
  });

  it("CD10 a disabled category keeps its items and subtotal but cannot receive new or copied items", async () => {
    await open();
    const subtotalBefore = within(card(SYS.id)).getByTestId("category-subtotal").textContent;
    expect(subtotalBefore).toContain("100,000");
    const moduleBefore = screen.getByTestId("module-subtotal").textContent;

    // A category that already has items starts collapsed: expand it to reach its rows.
    fireEvent.click(within(card(SYS.id)).getByRole("button", { name: /^裝潢工程/ }));
    // Add button and copy command are still on screen, but the latest bundle is already disabled.
    const addButton = within(card(SYS.id)).getByRole("button", { name: "新增項目" });
    ws!.update((b) => setCategoryDisabled(b, SYS.id, true));
    fireEvent.click(addButton);
    expect(ws!.bundle.items).toHaveLength(2);

    act(() => ws!.update((b) => setCategoryDisabled(b, SYS.id, false)));
    fireEvent.keyDown(within(card(SYS.id)).getByRole("button", { name: "更多操作" }), {
      key: "Enter",
    });
    const copyCommand = await screen.findByRole("menuitem", { name: "複製" });
    ws!.update((b) => setCategoryDisabled(b, SYS.id, true));
    fireEvent.click(copyCommand);
    expect(ws!.bundle.items).toHaveLength(2);

    await waitFor(() => expect(card(SYS.id)).toHaveAttribute("data-disabled", "true"));
    const c = within(card(SYS.id));
    expect(c.getByText("已停用")).toBeInTheDocument();
    expect(c.getByText(SYS.name)).toBeInTheDocument();
    expect(c.getAllByTestId("budget-item")).toHaveLength(1);
    expect(c.getByDisplayValue("項目 i-sys")).toBeInTheDocument();
    expect(c.getByTestId("category-subtotal").textContent).toBe(subtotalBefore);
    expect(screen.getByTestId("module-subtotal").textContent).toBe(moduleBefore);
    expect(c.queryByRole("button", { name: "新增項目" })).toBeNull();
    fireEvent.keyDown(c.getByRole("button", { name: "更多操作" }), { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "刪除" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "複製" })).toBeNull();
  });

  it("CD11 disabling categories changes no amount: A, S, B, C, contingency and subtotals", async () => {
    await open();
    const before = totals();
    expect(before.A).toBe(160000);
    act(() => ws!.update((b) => setCategoryDisabled(b, SYS.id, true)));
    act(() => ws!.update((b) => setCategoryDisabled(b, "cus-used", true)));
    act(() => ws!.update((b) => setCategoryDisabled(b, SYS_EMPTY.id, true)));
    expect(ws!.bundle.disabledCategoryIds).toEqual([SYS.id, "cus-used", SYS_EMPTY.id]);
    expect(ws!.categories.map((c) => c.id)).toContain(SYS.id);
    expect(ws!.categories.map((c) => c.id)).toContain("cus-used");
    expect(totals()).toEqual(before);
    act(() => ws!.update((b) => setCategoryDisabled(b, SYS.id, false)));
    expect(totals()).toEqual(before);
  });

  it("CD12 an empty disabled category moves to the disabled list and can be re-enabled", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: `停用分類 ${SYS_EMPTY.name}` }));
    expect(ws!.bundle.disabledCategoryIds).toEqual([SYS_EMPTY.id]);
    expect(card(SYS_EMPTY.id)).toBeUndefined();
    const parked = within(screen.getByTestId("disabled-categories"));
    expect(parked.getByText(SYS_EMPTY.name)).toBeInTheDocument();
    expect(parked.queryByRole("button", { name: `刪除分類 ${SYS_EMPTY.name}` })).toBeNull();

    fireEvent.click(parked.getByRole("button", { name: `重新啟用分類 ${SYS_EMPTY.name}` }));
    expect(ws!.bundle.disabledCategoryIds).toEqual([]);
    expect(screen.queryByTestId("disabled-categories")).toBeNull();
    // an empty category starts expanded, so its add button is already reachable
    fireEvent.click(within(card(SYS_EMPTY.id)).getByRole("button", { name: "新增項目" }));
    expect(ws!.bundle.items.filter((i) => i.expenseCategoryId === SYS_EMPTY.id)).toHaveLength(1);
  });

  it.each([
    ["damaged", [SYS.id, 3, SYS.id] as unknown, [SYS.id]],
    ["missing", undefined, []],
  ] as const)(
    "CD13 a draft with a %s disabledCategoryIds field is normalized on recovery",
    async (_label, rawValue, expected) => {
      const b = seeded();
      await commitProject(b, 0);
      const draft: Partial<ProjectBundle> = { ...b, project: { ...b.project, notes: "draft" } };
      if (rawValue === undefined) delete draft.disabledCategoryIds;
      else draft.disabledCategoryIds = rawValue as string[];
      await putDraft({
        projectId: b.project.id,
        baseVersion: 1,
        draftVersion: 2,
        revision: Date.now(),
        syncedToMain: false,
        bundle: draft as ProjectBundle,
        savedAt: new Date().toISOString(),
      });
      render(<Harness id={b.project.id} />);
      await waitFor(() => expect(ws?.bundle.project.notes).toBe("draft"));
      expect(ws!.bundle.disabledCategoryIds).toEqual(expected);
      expect(card(SYS.id)).toHaveAttribute("data-disabled", String(expected.length > 0));
      expect(ws!.bundle.items).toHaveLength(2);
    },
  );
});

describe("category cards start collapsed when they already hold items", () => {
  const toggle = (categoryId: string, name: RegExp) =>
    fireEvent.click(within(card(categoryId)).getByRole("button", { name }));

  it("CD15 a category with items starts collapsed but keeps its name, count and subtotal visible", async () => {
    await open();
    const c = within(card(SYS.id));
    expect(c.queryAllByTestId("budget-item")).toHaveLength(0);
    expect(c.queryByRole("button", { name: "新增項目" })).toBeNull();
    expect(c.getByText(SYS.name)).toBeInTheDocument();
    expect(c.getByText("1 筆")).toBeInTheDocument();
    expect(c.getByTestId("category-subtotal").textContent).toContain("100,000");
    expect(within(card("cus-used")).queryAllByTestId("budget-item")).toHaveLength(0);
    expect(within(card("cus-used")).getByTestId("category-subtotal").textContent).toContain(
      "60,000",
    );
  });

  it("CD16 a category without items starts expanded so an item can be added right away", async () => {
    await open();
    fireEvent.click(within(card(SYS_EMPTY.id)).getByRole("button", { name: "新增項目" }));
    expect(ws!.bundle.items.filter((i) => i.expenseCategoryId === SYS_EMPTY.id)).toHaveLength(1);
    // it stays open after the first item is added
    expect(within(card(SYS_EMPTY.id)).getAllByTestId("budget-item")).toHaveLength(1);
    expect(within(card("cus-free")).getByRole("button", { name: "新增項目" })).toBeInTheDocument();
  });

  it("CD17 expanding and collapsing by hand changes no data, subtotal or total, and editing still works", async () => {
    const b = await open();
    const before = totals();
    const itemsBefore = ws!.bundle.items;
    const savedBefore = localStorage.getItem(projectKey(b.project.id));

    toggle(SYS.id, /^裝潢工程/);
    expect(within(card(SYS.id)).getAllByTestId("budget-item")).toHaveLength(1);
    expect(within(card(SYS.id)).getByDisplayValue("項目 i-sys")).toBeInTheDocument();
    toggle(SYS.id, /^裝潢工程/);
    expect(within(card(SYS.id)).queryAllByTestId("budget-item")).toHaveLength(0);
    toggle(SYS_EMPTY.id, /^空調工程/);
    expect(within(card(SYS_EMPTY.id)).queryByRole("button", { name: "新增項目" })).toBeNull();

    expect(ws!.bundle.items).toBe(itemsBefore);
    expect(totals()).toEqual(before);
    expect(within(card(SYS.id)).getByTestId("category-subtotal").textContent).toContain("100,000");
    expect(localStorage.getItem(projectKey(b.project.id))).toBe(savedBefore);

    // rows are still editable after expanding again, and the collapsed header follows the edit
    toggle(SYS.id, /^裝潢工程/);
    fireEvent.change(within(card(SYS.id)).getByLabelText("單價"), { target: { value: "70000" } });
    expect(ws!.bundle.items.find((i) => i.id === "i-sys")?.unitPrice).toBe(70000);
    toggle(SYS.id, /^裝潢工程/);
    expect(within(card(SYS.id)).getByTestId("category-subtotal").textContent).toContain("140,000");
    expect(totals().A).toBe(before.A + 40000);
  });

  it("CD18 a disabled category with earlier items starts collapsed, stays counted, and shows its items when expanded", async () => {
    const b = seeded();
    b.disabledCategoryIds = [SYS.id];
    await open(b);
    const c = within(card(SYS.id));
    expect(card(SYS.id)).toHaveAttribute("data-disabled", "true");
    expect(c.getByText("已停用")).toBeInTheDocument();
    expect(c.queryAllByTestId("budget-item")).toHaveLength(0);
    expect(c.getByTestId("category-subtotal").textContent).toContain("100,000");
    expect(totals().A).toBe(160000);

    toggle(SYS.id, /^裝潢工程/);
    expect(c.getAllByTestId("budget-item")).toHaveLength(1);
    expect(c.queryByRole("button", { name: "新增項目" })).toBeNull();
    // enabling and disabling from the header works while collapsed and keeps the amounts
    toggle(SYS.id, /^裝潢工程/);
    fireEvent.click(screen.getByRole("button", { name: `重新啟用分類 ${SYS.name}` }));
    expect(ws!.bundle.disabledCategoryIds).toEqual([]);
    expect(totals().A).toBe(160000);
  });
});
