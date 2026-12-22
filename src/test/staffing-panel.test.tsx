/** SP01–SP16: V1.1 staffing plan screen, pay mode, saving, and the two duplication entries. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  type AnyRoute,
} from "@tanstack/react-router";
import { toast } from "sonner";
import { StaffingPlansPanel } from "@/components/workspace/StaffingPlansPanel";
import {
  useProjectWorkspaceState,
  WorkspaceContext,
  type Workspace,
} from "@/hooks/use-project-workspace";
import { getAutosaveQueue } from "@/lib/autosave";
import {
  getDraft,
  putDraft,
  resetDraftDbForTests,
  type ProjectDraft,
} from "@/lib/projectDraftStore";
import {
  commitProject,
  createProjectBundle,
  getProjectRepository,
  INDEX_KEY,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import { Route as ProjectsIndexRoute } from "@/routes/_authenticated/projects.index";
import type { OperatingPlan, StaffingPayMode, StaffingPlan } from "@/types/operatingPlan";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// jsdom lacks these; the Radix menu and dialog need them.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => {};

const base = { clinicName: "安心診所", specialtyName: "牙科" };
/** Most tests work in custom_staffing mode, where wages and replacement picks count. */
const operating = (
  staffingPlans: StaffingPlan[] = [],
  staffingPayMode: StaffingPayMode = "custom_staffing",
): OperatingPlan => ({
  revenue: { baselineVisitCount: 1200, monthlyNhiRevenue: 600000, monthlySelfPayRevenue: 250000 },
  fixedCosts: [
    { id: "fc-rent", name: "租金", monthlyAmount: 80000, notes: null, sortOrder: 0 },
    { id: "fc-pay", name: "人事", monthlyAmount: 300000, notes: null, sortOrder: 1 },
  ],
  variableCosts: {
    variableCostMode: "total",
    monthlyVariableCost: 90000,
    variableCostPerVisit: null,
  },
  staffingPayMode,
  staffingPlans,
  adoptedStaffingPlanId: null,
});
const planA = (over: Partial<StaffingPlan> = {}): StaffingPlan => ({
  id: "sp-a",
  name: "方案 A",
  roles: [{ id: "r-1", name: "護理師", headcount: 2, monthlyWagePerPerson: 45000 }],
  replacedFixedCostIds: ["fc-pay"],
  hasReplacementReferenceError: false,
  ...over,
});
const setMode = (name: "沿用既有固定成本" | "自行設定薪酬") =>
  fireEvent.click(screen.getByRole("radio", { name }));

let ws: Workspace | null = null;
function Harness({ id }: { id: string }) {
  const { workspace } = useProjectWorkspaceState(id);
  ws = workspace;
  if (!workspace) return null;
  return (
    <WorkspaceContext.Provider value={workspace}>
      <StaffingPlansPanel key={id} />
    </WorkspaceContext.Provider>
  );
}
async function open(plan: OperatingPlan = operating()) {
  const b: ProjectBundle = { ...createProjectBundle(base), operatingPlan: plan };
  await commitProject(b, 0);
  const view = render(<Harness id={b.project.id} />);
  await waitFor(() => expect(ws).not.toBeNull());
  return { id: b.project.id, view };
}
const op = () => ws!.bundle.operatingPlan;
const plans = () => op().staffingPlans;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const stored = (id: string) =>
  JSON.parse(localStorage.getItem(projectKey(id)) ?? "null") as ProjectBundle | null;
const cards = () => screen.queryAllByTestId("staffing-plan");
const card = (i: number) => within(cards()[i]!);
const statusOf = (i: number) => cards()[i]!.getAttribute("data-status");
const addPlan = () => fireEvent.click(screen.getByRole("button", { name: "新增方案" }));
const addRole = (i: number) => fireEvent.click(card(i).getByRole("button", { name: "新增職務" }));
const roleRow = (i: number, r: number) => within(card(i).getAllByTestId("staffing-role")[r]!);
const input = (scope: ReturnType<typeof within>, label: string) =>
  scope.getByLabelText(label) as HTMLInputElement;
async function deletePlan(i: number) {
  fireEvent.click(card(i).getByRole("button", { name: /^刪除方案/ }));
  fireEvent.click(await screen.findByRole("button", { name: "刪除方案" }));
}
const keys = () => Object.keys(localStorage).sort();

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  resetDraftDbForTests();
  ws = null;
});

describe("staffing plans screen", () => {
  it("SP01 at most three plans: the fourth cannot be added, and deleting one allows adding again", async () => {
    await open();
    expect(screen.getByText("尚未建立人力配置方案")).toBeInTheDocument();
    expect(plans()).toEqual([]);

    addPlan();
    addPlan();
    expect(screen.getByRole("button", { name: "新增方案" })).toBeEnabled();
    expect(screen.queryByTestId("staffing-limit-note")).toBeNull();
    addPlan();
    expect(plans().map((p) => p.name)).toEqual(["方案 A", "方案 B", "方案 C"]);
    expect(new Set(plans().map((p) => p.id)).size).toBe(3);
    expect(screen.getByRole("button", { name: "新增方案" })).toBeDisabled();
    expect(screen.getByTestId("staffing-limit-note").textContent).toContain("3 組方案上限");
    addPlan();
    expect(plans()).toHaveLength(3);
    expect(cards()).toHaveLength(3);

    await deletePlan(1);
    expect(plans().map((p) => p.name)).toEqual(["方案 A", "方案 C"]);
    expect(screen.getByRole("button", { name: "新增方案" })).toBeEnabled();
    addPlan();
    expect(plans().map((p) => p.name)).toEqual(["方案 A", "方案 C", "方案 B"]);
    expect(screen.getByRole("button", { name: "新增方案" })).toBeDisabled();
  });

  it("SP02 plan name and roles can be added, edited and deleted; wages and totals follow the input", async () => {
    await open();
    addPlan();
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-status").textContent).toContain("至少一個職務");
    expect(card(0).getByText("尚未新增職務")).toBeInTheDocument();

    type(input(card(0), "方案名稱"), "精簡編制");
    expect(plans()[0]!.name).toBe("精簡編制");
    type(input(card(0), "方案名稱"), "");
    expect(plans()[0]!.name).toBe("");
    expect(card(0).getByText("方案名稱為必填，不可空白。")).toBeInTheDocument();
    type(input(card(0), "方案名稱"), "精簡編制");
    fireEvent.click(card(0).getByRole("checkbox", { name: /人事/ }));

    addRole(0);
    addRole(0);
    // A new role is blank: no made-up headcount or wage.
    expect(plans()[0]!.roles.map((r) => [r.name, r.headcount, r.monthlyWagePerPerson])).toEqual([
      ["", null, null],
      ["", null, null],
    ]);
    expect(input(roleRow(0, 0), "人數").value).toBe("");
    expect(input(roleRow(0, 0), "每人每月預估薪酬").value).toBe("");

    type(input(roleRow(0, 0), "職務名稱"), "護理師");
    type(input(roleRow(0, 0), "人數"), "2");
    type(input(roleRow(0, 0), "每人每月預估薪酬"), "45000");
    expect(roleRow(0, 0).getByTestId("staffing-role-wage").textContent).toContain("NT$ 90,000");
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-total").textContent).toContain("尚無法計算");

    type(input(roleRow(0, 1), "職務名稱"), "醫師");
    type(input(roleRow(0, 1), "人數"), "1");
    type(input(roleRow(0, 1), "每人每月預估薪酬"), "180000");
    expect(statusOf(0)).toBe("valid");
    expect(card(0).getByTestId("staffing-status").textContent).toContain("資料完整");
    expect(card(0).getByTestId("staffing-total").textContent).toContain("NT$ 270,000");
    expect(card(0).getByTestId("staffing-total").textContent).toContain("合計 3 人");
    expect(ws!.staffing.plans[0]!.totalMonthlyWage).toBe(270000);

    type(input(roleRow(0, 1), "人數"), "2");
    expect(card(0).getByTestId("staffing-total").textContent).toContain("NT$ 450,000");

    // Out-of-range numbers show an error and never reach the data.
    type(input(roleRow(0, 0), "人數"), "-1");
    expect(roleRow(0, 0).getByRole("alert").textContent).toContain("不得小於 0");
    type(input(roleRow(0, 0), "人數"), "1.5");
    expect(roleRow(0, 0).getByRole("alert").textContent).toContain("必須為整數");
    type(input(roleRow(0, 0), "每人每月預估薪酬"), "-5");
    expect(plans()[0]!.roles[0]).toMatchObject({ headcount: 2, monthlyWagePerPerson: 45000 });

    const keptId = plans()[0]!.roles[1]!.id;
    fireEvent.click(roleRow(0, 0).getByRole("button", { name: "刪除職務 護理師" }));
    expect(plans()[0]!.roles.map((r) => [r.id, r.name])).toEqual([[keptId, "醫師"]]);
    expect(card(0).getAllByTestId("staffing-role")).toHaveLength(1);
    expect(card(0).getByTestId("staffing-total").textContent).toContain("NT$ 360,000");

    await deletePlan(0);
    expect(plans()).toEqual([]);
    expect(screen.getByText("尚未建立人力配置方案")).toBeInTheDocument();
  });

  it("SP03 status notes: blank wage is incomplete, explicit 0 warns, both together keep both, 0 people needs no wage", async () => {
    await open(operating([planA()]));
    expect(statusOf(0)).toBe("valid");
    expect(card(0).queryByTestId("staffing-zero-wage-note")).toBeNull();

    type(input(roleRow(0, 0), "每人每月預估薪酬"), "");
    expect(plans()[0]!.roles[0]!.monthlyWagePerPerson).toBeNull();
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-status").textContent).toContain("每人每月預估薪酬");
    expect(card(0).queryByTestId("staffing-zero-wage-note")).toBeNull();
    expect(roleRow(0, 0).getByTestId("staffing-role-wage").textContent).toContain("尚無法計算");

    type(input(roleRow(0, 0), "每人每月預估薪酬"), "0");
    expect(plans()[0]!.roles[0]!.monthlyWagePerPerson).toBe(0);
    expect(statusOf(0)).toBe("zero_wage_warning");
    expect(card(0).getByTestId("staffing-status").textContent).toContain("含零薪酬職務");
    expect(card(0).getByTestId("staffing-zero-wage-note")).toBeInTheDocument();
    expect(roleRow(0, 0).getByTestId("staffing-role-zero-wage")).toBeInTheDocument();
    expect(card(0).getByTestId("staffing-total").textContent).toContain("NT$ 0");

    // A second, blank role: incomplete is the main status, the zero-wage note stays.
    addRole(0);
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-zero-wage-note")).toBeInTheDocument();
    expect(card(0).getByTestId("staffing-total").textContent).toContain("尚無法計算");

    // 0 people = not hired: no wage needed, and clearing headcount gives null, not 0.
    type(input(roleRow(0, 1), "職務名稱"), "藥師");
    type(input(roleRow(0, 1), "人數"), "0");
    expect(plans()[0]!.roles[1]).toMatchObject({ headcount: 0, monthlyWagePerPerson: null });
    expect(statusOf(0)).toBe("zero_wage_warning");
    expect(roleRow(0, 1).queryByTestId("staffing-role-zero-wage")).toBeNull();
    type(input(roleRow(0, 1), "人數"), "");
    expect(plans()[0]!.roles[1]!.headcount).toBeNull();
    expect(statusOf(0)).toBe("incomplete");
    // Nothing on the screen names a best plan.
    expect(screen.queryByText(/最佳|建議採用|推薦/)).toBeNull();
    expect(screen.getByText(/不代表建議的人力配置/)).toBeInTheDocument();
  });

  it("SP04 replaced fixed costs are picked per plan, by id, without ever changing the fixed costs", async () => {
    await open(
      operating([
        planA({ replacedFixedCostIds: [] }),
        planA({ id: "sp-b", name: "方案 B", replacedFixedCostIds: [] }),
      ]),
    );
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-status").textContent).toContain("至少一筆替代固定成本");
    const fixedBefore = op().fixedCosts;
    const box = (i: number, name: RegExp) => card(i).getByRole("checkbox", { name });
    expect(box(0, /租金/)).not.toBeChecked();

    fireEvent.click(box(0, /人事/));
    fireEvent.click(box(0, /租金/));
    expect(plans()[0]!.replacedFixedCostIds).toEqual(["fc-pay", "fc-rent"]);
    expect(plans()[1]!.replacedFixedCostIds).toEqual([]);
    expect(box(1, /人事/)).not.toBeChecked();
    fireEvent.click(box(0, /租金/));
    expect(plans()[0]!.replacedFixedCostIds).toEqual(["fc-pay"]);
    expect(box(0, /人事/)).toBeChecked();
    expect(op().fixedCosts).toBe(fixedBefore);
    expect(ws!.staffing.plans[0]!.isUsable).toBe(true);
    expect(card(0).queryByTestId("replacement-errors")).toBeNull();

    // The replaced fixed cost is deleted elsewhere: the plan shows the problem; nothing is auto-fixed.
    act(() =>
      ws!.update((b) => ({
        ...b,
        operatingPlan: {
          ...b.operatingPlan,
          fixedCosts: b.operatingPlan.fixedCosts.filter((f) => f.id !== "fc-pay"),
        },
      })),
    );
    expect(plans()[0]!.replacedFixedCostIds).toEqual(["fc-pay"]);
    expect(card(0).getByTestId("replacement-errors").textContent).toContain("已不存在");
    expect(ws!.staffing.plans[0]!.isUsable).toBe(false);
    expect(statusOf(0)).toBe("incomplete");
    fireEvent.click(card(0).getByRole("button", { name: "移除失效與重複的選取" }));
    expect(plans()[0]!.replacedFixedCostIds).toEqual([]);
    expect(plans()[0]!.hasReplacementReferenceError).toBe(false);
    // Nothing is replaced any more: the plan waits for a new pick.
    expect(ws!.staffing.plans[0]!.isUsable).toBe(false);
    expect(card(0).getByTestId("staffing-status").textContent).toContain("至少一筆替代固定成本");
  });

  it("SP05 a replacement reference error is only cleared by an explicit confirmation", async () => {
    await open(
      operating([planA({ replacedFixedCostIds: ["fc-rent"], hasReplacementReferenceError: true })]),
    );
    const alert = () => card(0).getByTestId("replacement-reference-error");
    expect(alert().textContent).toContain("尚未解除");
    expect(alert().textContent).toContain("對應不到原本的固定成本");
    expect(card(0).getByTestId("replacement-kept").textContent).toContain("租金");
    expect(screen.queryByRole("button", { name: /重新檢查/ })).toBeNull();
    expect(ws!.staffing.plans[0]!.isUsable).toBe(false);
    // The re-pick list starts empty, whatever is still kept.
    const box = (name: RegExp) => within(alert()).getByRole("checkbox", { name });
    expect(box(/租金/)).not.toBeChecked();
    expect(card(0).getByRole("button", { name: "確認替代項目" })).toBeDisabled();

    // Ticking alone and editing roles change nothing about the flag or the stored list.
    fireEvent.click(box(/人事/));
    type(input(roleRow(0, 0), "人數"), "3");
    expect(plans()[0]).toMatchObject({
      replacedFixedCostIds: ["fc-rent"],
      hasReplacementReferenceError: true,
    });

    fireEvent.click(card(0).getByRole("button", { name: "確認替代項目" }));
    expect(plans()[0]).toMatchObject({
      replacedFixedCostIds: ["fc-pay"],
      hasReplacementReferenceError: false,
    });
    expect(card(0).queryByTestId("replacement-reference-error")).toBeNull();
    expect(card(0).getByRole("checkbox", { name: /人事/ })).toBeChecked();
    expect(ws!.staffing.plans[0]!.isUsable).toBe(true);
  });

  it("SP06 'replace nothing' also clears the reference error, and the flag survives a save and reload until then", async () => {
    const { id, view } = await open(
      operating([planA({ replacedFixedCostIds: [], hasReplacementReferenceError: true })]),
    );
    expect(card(0).getByTestId("replacement-kept").textContent).toContain("無");
    type(input(card(0), "方案名稱"), "改名");
    await waitFor(() => expect(ws!.saveStatus).toBe("saved"));
    expect(stored(id)!.operatingPlan.staffingPlans[0]!.hasReplacementReferenceError).toBe(true);
    view.unmount();
    render(<Harness id={id} />);
    expect(card(0).getByTestId("replacement-reference-error")).toBeInTheDocument();

    fireEvent.click(card(0).getByRole("button", { name: "確認不取代任何固定成本" }));
    expect(plans()[0]).toMatchObject({
      replacedFixedCostIds: [],
      hasReplacementReferenceError: false,
    });
    expect(card(0).queryByTestId("replacement-reference-error")).toBeNull();
    await waitFor(() => expect(ws!.saveStatus).toBe("saved"));
    expect(stored(id)!.operatingPlan.staffingPlans[0]!.hasReplacementReferenceError).toBe(false);
  });

  it("SP07 blank and explicit 0 stay different through autosave and reload; other operating data is untouched", async () => {
    const { id, view } = await open();
    const before = op();
    const budget = ws!.budget;
    addPlan();
    for (const [i, name, head, wage] of [
      [0, "護理師", "2", ""],
      [1, "實習", "1", "0"],
      [2, "藥師", "0", ""],
      [3, "櫃檯", "", "30000"],
    ] as const) {
      addRole(0);
      type(input(roleRow(0, i), "職務名稱"), name);
      type(input(roleRow(0, i), "人數"), head);
      type(input(roleRow(0, i), "每人每月預估薪酬"), wage);
    }
    fireEvent.click(card(0).getByRole("checkbox", { name: /人事/ }));
    expect(ws!.budget).toBe(budget);
    await waitFor(() => expect(ws!.saveStatus).toBe("saved"));

    const saved = stored(id)!;
    expect(saved.version).toBeGreaterThan(1);
    const expected = [
      ["護理師", 2, null],
      ["實習", 1, 0],
      ["藥師", 0, null],
      ["櫃檯", null, 30000],
    ];
    const rolesOf = (p: StaffingPlan) =>
      p.roles.map((r) => [r.name, r.headcount, r.monthlyWagePerPerson]);
    expect(rolesOf(saved.operatingPlan.staffingPlans[0]!)).toEqual(expected);
    expect(saved.operatingPlan.staffingPlans[0]!.replacedFixedCostIds).toEqual(["fc-pay"]);
    expect(saved.operatingPlan.adoptedStaffingPlanId).toBeNull();
    // Status and totals are computed, never stored.
    expect(Object.keys(saved.operatingPlan.staffingPlans[0]!).sort()).toEqual([
      "hasReplacementReferenceError",
      "id",
      "name",
      "replacedFixedCostIds",
      "roles",
    ]);
    expect(saved.operatingPlan.revenue).toEqual(before.revenue);
    expect(saved.operatingPlan.fixedCosts).toEqual(before.fixedCosts);
    expect(saved.operatingPlan.variableCosts).toEqual(before.variableCosts);
    expect(keys()).toEqual([INDEX_KEY, projectKey(id)].sort());

    view.unmount();
    render(<Harness id={id} />);
    expect(rolesOf(plans()[0]!)).toEqual(expected);
    expect(input(roleRow(0, 0), "每人每月預估薪酬").value).toBe("");
    expect(input(roleRow(0, 1), "每人每月預估薪酬").value).toBe("0");
    expect(input(roleRow(0, 2), "人數").value).toBe("0");
    expect(input(roleRow(0, 3), "人數").value).toBe("");
    expect(roleRow(0, 0).queryByTestId("staffing-role-zero-wage")).toBeNull();
    expect(roleRow(0, 1).getByTestId("staffing-role-zero-wage")).toBeInTheDocument();
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-zero-wage-note")).toBeInTheDocument();
    expect(card(0).getByRole("checkbox", { name: /人事/ })).toBeChecked();
  });

  it("SP08 an adopted plan cannot be deleted, and its adopted id is left alone", async () => {
    const plan = operating([planA()]);
    plan.adoptedStaffingPlanId = "sp-a";
    await open(plan);
    expect(card(0).getByRole("button", { name: /^刪除方案/ })).toBeDisabled();
    expect(card(0).getByText("此方案目前為採用中的方案，不能刪除。")).toBeInTheDocument();
    type(input(roleRow(0, 0), "每人每月預估薪酬"), "");
    expect(statusOf(0)).toBe("incomplete");
    expect(op().adoptedStaffingPlanId).toBe("sp-a");
  });

  it("SP09 a draft written before staffing existed is recovered with [] and null; a flagged draft stays flagged", async () => {
    const b: ProjectBundle = { ...createProjectBundle(base), operatingPlan: operating() };
    await commitProject(b, 0);
    const { staffingPlans: _s, adoptedStaffingPlanId: _a, ...legacyPlan } = operating();
    const draft = (operatingPlan: unknown) =>
      putDraft({
        projectId: b.project.id,
        baseVersion: 1,
        draftVersion: 2,
        revision: 1,
        syncedToMain: false,
        bundle: { ...b, version: 1, operatingPlan } as ProjectBundle,
        savedAt: "",
      });
    await draft({ ...legacyPlan, revenue: { ...legacyPlan.revenue, baselineVisitCount: 999 } });
    const first = renderHook(() => useProjectWorkspaceState(b.project.id));
    await waitFor(() =>
      expect(first.result.current.workspace?.bundle.operatingPlan.revenue.baselineVisitCount).toBe(
        999,
      ),
    );
    expect(first.result.current.workspace!.bundle.operatingPlan.staffingPlans).toEqual([]);
    expect(first.result.current.workspace!.bundle.operatingPlan.adoptedStaffingPlanId).toBeNull();
    expect(first.result.current.workspace!.staffing.plans).toEqual([]);
    await waitFor(() => expect(first.result.current.workspace!.saveStatus).toBe("saved"));
    first.unmount();

    const version = stored(b.project.id)!.version!;
    await putDraft({
      projectId: b.project.id,
      baseVersion: version,
      draftVersion: version + 1,
      revision: 5,
      syncedToMain: false,
      bundle: {
        ...stored(b.project.id)!,
        operatingPlan: {
          ...operating([planA({ hasReplacementReferenceError: true })]),
          adoptedStaffingPlanId: "sp-gone",
        },
      },
      savedAt: "",
    });
    const second = renderHook(() => useProjectWorkspaceState(b.project.id));
    await waitFor(() =>
      expect(second.result.current.workspace?.bundle.operatingPlan.staffingPlans).toHaveLength(1),
    );
    const recovered = second.result.current.workspace!.bundle.operatingPlan;
    expect(recovered.staffingPlans[0]!.hasReplacementReferenceError).toBe(true);
    expect(recovered.adoptedStaffingPlanId).toBe("sp-gone");
  });
});

describe("staffing pay mode", () => {
  const snapshot = () => JSON.stringify({ ...op(), staffingPayMode: null });

  it("SP13 a new project starts in 'existing fixed costs': wages are locked and take no part in the status", async () => {
    const b = createProjectBundle(base);
    await commitProject(b, 0);
    render(<Harness id={b.project.id} />);
    await waitFor(() => expect(ws).not.toBeNull());
    expect(op().staffingPayMode).toBe("existing_fixed_costs");
    expect(screen.getByTestId("staffing-pay-mode-active").textContent).toContain(
      "沿用既有固定成本",
    );
    expect(screen.getByRole("radio", { name: "沿用既有固定成本" })).toBeChecked();

    addPlan();
    addRole(0);
    expect(input(roleRow(0, 0), "每人每月預估薪酬")).toBeDisabled();
    expect(input(roleRow(0, 0), "人數")).toBeEnabled();
    type(input(roleRow(0, 0), "職務名稱"), "護理師");
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-status").textContent).toContain("人數");
    type(input(roleRow(0, 0), "人數"), "2");
    // Blank wage and no replaced fixed cost: still complete in this mode.
    expect(plans()[0]!.roles[0]!.monthlyWagePerPerson).toBeNull();
    expect(plans()[0]!.replacedFixedCostIds).toEqual([]);
    expect(statusOf(0)).toBe("valid");
    expect(card(0).queryByTestId("staffing-zero-wage-note")).toBeNull();
    expect(card(0).getByTestId("staffing-total").textContent).toContain("不計算");
    expect(card(0).getByTestId("staffing-total").textContent).toContain("合計 2 人");
    expect(ws!.staffing.plans[0]!.totalMonthlyWage).toBeNull();
    // No adopt entry in this phase.
    expect(screen.queryByRole("button", { name: /採用/ })).toBeNull();
  });

  it("SP14 switching the mode changes only the mode: wages, replaced ids, flags, the adopted id and every id stay, and wages unlock again", async () => {
    const plan = operating([
      planA({
        roles: [
          { id: "r-1", name: "護理師", headcount: 2, monthlyWagePerPerson: 45000 },
          { id: "r-2", name: "實習", headcount: 1, monthlyWagePerPerson: 0 },
          { id: "r-3", name: "醫師", headcount: 1, monthlyWagePerPerson: null },
        ],
      }),
      planA({
        id: "sp-b",
        name: "方案 B",
        replacedFixedCostIds: ["fc-rent", "gone"],
        hasReplacementReferenceError: true,
      }),
    ]);
    plan.adoptedStaffingPlanId = "sp-a";
    const { id, view } = await open(plan);
    const before = snapshot();
    const fixedBefore = op().fixedCosts;
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-zero-wage-note")).toBeInTheDocument();
    expect(statusOf(1)).toBe("incomplete");

    setMode("沿用既有固定成本");
    expect(op().staffingPayMode).toBe("existing_fixed_costs");
    expect(snapshot()).toBe(before);
    expect(op().fixedCosts).toBe(fixedBefore);
    expect(op().adoptedStaffingPlanId).toBe("sp-a");
    // Locked, with the stored values still showing.
    const wage = (r: number) => input(roleRow(0, r), "每人每月預估薪酬");
    expect([wage(0).disabled, wage(1).disabled, wage(2).disabled]).toEqual([true, true, true]);
    expect([wage(0).value, wage(1).value, wage(2).value]).toEqual(["45,000", "0", ""]);
    // Blank and 0 wages, a dangling pick and the flag no longer count.
    expect(statusOf(0)).toBe("valid");
    expect(statusOf(1)).toBe("valid");
    expect(screen.queryByTestId("staffing-zero-wage-note")).toBeNull();
    expect(screen.queryByTestId("staffing-role-zero-wage")).toBeNull();
    // The whole replacement UI, including the stale-reference repair UI, is hidden in this mode.
    expect(screen.queryByRole("heading", { name: "此方案取代的既有固定成本" })).toBeNull();
    expect(screen.queryByTestId("replacement-reference-error")).toBeNull();
    expect(screen.queryByTestId("replacement-errors")).toBeNull();
    expect(screen.queryByRole("button", { name: "確認替代項目" })).toBeNull();
    expect(screen.queryByRole("button", { name: "確認不取代任何固定成本" })).toBeNull();
    expect(card(0).queryByRole("checkbox")).toBeNull();
    expect(card(1).queryByRole("checkbox")).toBeNull();
    expect(snapshot()).toBe(before);
    // Headcount still counts.
    type(input(roleRow(0, 2), "人數"), "");
    expect(statusOf(0)).toBe("incomplete");
    type(input(roleRow(0, 2), "人數"), "1");
    expect(snapshot()).toBe(before);

    await waitFor(() => expect(ws!.saveStatus).toBe("saved"));
    expect(stored(id)!.operatingPlan).toEqual({ ...plan, staffingPayMode: "existing_fixed_costs" });
    view.unmount();
    render(<Harness id={id} />);
    expect(op().staffingPayMode).toBe("existing_fixed_costs");
    expect(input(roleRow(0, 0), "每人每月預估薪酬")).toBeDisabled();

    setMode("自行設定薪酬");
    expect(op()).toEqual(plan);
    expect([wage(0).disabled, wage(0).value, wage(1).value, wage(2).value]).toEqual([
      false,
      "45,000",
      "0",
      "",
    ]);
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-zero-wage-note")).toBeInTheDocument();
    expect(statusOf(1)).toBe("incomplete");
    // Switching back restores the original selections and repair controls without changing data.
    expect(screen.getAllByRole("heading", { name: "此方案取代的既有固定成本" })).toHaveLength(2);
    expect(card(0).getByRole("checkbox", { name: /人事/ })).toBeChecked();
    expect(card(0).getByRole("checkbox", { name: /租金/ })).not.toBeChecked();
    expect(card(1).getByTestId("replacement-reference-error")).toBeInTheDocument();
    expect(card(1).getByTestId("replacement-kept").textContent).toContain("租金");
    expect(card(1).getByTestId("replacement-kept").textContent).toContain("已不存在的項目");
    expect(card(1).getByRole("checkbox", { name: /租金/ })).toBeEnabled();
    expect(card(1).getByRole("button", { name: "確認不取代任何固定成本" })).toBeEnabled();
    expect(op()).toEqual(plan);
    type(wage(2), "180000");
    expect(plans()[0]!.roles[2]!.monthlyWagePerPerson).toBe(180000);
    expect(statusOf(0)).toBe("zero_wage_warning");
  });

  it("SP15 every fixed cost can be picked as replaced; one with a blank amount makes the plan incomplete with a clear note", async () => {
    const plan = operating([planA({ replacedFixedCostIds: [] })]);
    plan.fixedCosts = [
      ...plan.fixedCosts,
      { id: "fc-power", name: "水電", monthlyAmount: 12000, notes: null, sortOrder: 2 },
      { id: "fc-soft", name: "軟體訂閱", monthlyAmount: null, notes: null, sortOrder: 3 },
    ];
    await open(plan);
    const boxes = card(0).getAllByRole("checkbox");
    expect(boxes).toHaveLength(4);
    boxes.forEach((b) => expect(b).toBeEnabled());
    for (const name of [/租金/, /水電/, /人事/]) {
      fireEvent.click(card(0).getByRole("checkbox", { name }));
      expect(statusOf(0)).toBe("valid");
    }
    fireEvent.click(card(0).getByRole("checkbox", { name: /軟體訂閱/ }));
    expect(plans()[0]!.replacedFixedCostIds).toEqual(["fc-rent", "fc-power", "fc-pay", "fc-soft"]);
    expect(statusOf(0)).toBe("incomplete");
    expect(card(0).getByTestId("staffing-status").textContent).toContain("替代固定成本金額未填");
    expect(card(0).getByTestId("staffing-total").textContent).toContain("NT$ 90,000");
    fireEvent.click(card(0).getByRole("checkbox", { name: /軟體訂閱/ }));
    expect(statusOf(0)).toBe("valid");
  });

  it("替代項目未完成仍顯示薪酬總額，且保留不完整提示與不可使用狀態", async () => {
    await open(
      operating([
        planA({ replacedFixedCostIds: [] }),
        planA({
          id: "sp-b",
          name: "方案 B",
          replacedFixedCostIds: ["gone"],
          hasReplacementReferenceError: true,
        }),
      ]),
    );
    for (const i of [0, 1]) {
      expect(card(i).getByTestId("staffing-total").textContent).toContain("NT$ 90,000");
      expect(statusOf(i)).toBe("incomplete");
      expect(card(i).getByTestId("staffing-status").textContent).toContain(
        "補齊前方案仍不可正式套用",
      );
      expect(card(i).getByTestId("staffing-status").textContent).not.toContain(
        "不會產生方案薪酬總額",
      );
      expect(ws!.staffing.plans[i]!.isUsable).toBe(false);
    }
    expect(card(0).getByTestId("staffing-status").textContent).toContain("至少一筆替代固定成本");
    expect(card(1).getByTestId("replacement-reference-error")).toBeInTheDocument();
    expect(card(1).getByTestId("staffing-status").textContent).toContain(
      "替代項目關聯異常尚未解除",
    );
    type(input(roleRow(0, 0), "每人每月預估薪酬"), "");
    expect(card(0).getByTestId("staffing-total").textContent).toContain("尚無法計算");
    type(input(roleRow(0, 0), "每人每月預估薪酬"), "0");
    expect(card(0).getByTestId("staffing-total").textContent).toContain("NT$ 0");
    expect(card(0).getByTestId("staffing-zero-wage-note")).toBeInTheDocument();
    expect(statusOf(0)).toBe("incomplete");
    setMode("沿用既有固定成本");
    expect(card(0).getByTestId("staffing-total").textContent).toContain(
      "不計算（沿用既有固定成本）",
    );
    expect(ws!.staffing.plans[0]!.totalMonthlyWage).toBeNull();
  });

  it("SP16 an original fixed cost with a blank name or amount keeps the operating result unavailable, in either mode", async () => {
    for (const patch of [{ monthlyAmount: null }, { name: "" }]) {
      cleanup();
      localStorage.clear();
      ws = null;
      const plan = operating([planA()]);
      plan.fixedCosts = [plan.fixedCosts[0]!, { ...plan.fixedCosts[1]!, ...patch }];
      await open(plan);
      for (const mode of ["沿用既有固定成本", "自行設定薪酬"] as const) {
        setMode(mode);
        const o = ws!.operating;
        expect(o.fixedCostStatus).toBe("incomplete");
        expect(o.isCostDataComplete).toBe(false);
        expect(o.fixedCostTotal.status).toBe("unavailable");
        expect(o.operatingBalance.status).toBe("unavailable");
      }
    }
  });
});

describe("duplication entries with staffing plans", () => {
  const broken = (): OperatingPlan => ({
    ...operating([planA()]),
    adoptedStaffingPlanId: "sp-gone",
  });

  it("SP10 'save as copy' with a broken adopted plan stops: no copy, notice shown, pending edits and draft kept", async () => {
    const b: ProjectBundle = { ...createProjectBundle(base), operatingPlan: broken() };
    await commitProject(b, 0);
    const { result } = renderHook(() => useProjectWorkspaceState(b.project.id));
    await waitFor(() => expect(result.current.workspace).not.toBeNull());
    const before = keys();

    // An unsaved edit is pending when the copy is attempted.
    act(() =>
      result.current.workspace!.update((x) => ({
        ...x,
        operatingPlan: {
          ...x.operatingPlan,
          revenue: { ...x.operatingPlan.revenue, baselineVisitCount: 1500 },
        },
      })),
    );
    await waitFor(async () => expect(await getDraft(b.project.id)).not.toBeNull());
    let copyId: string | null = "unset";
    await act(async () => {
      copyId = await result.current.workspace!.saveAsCopy();
    });
    expect(copyId).toBeNull();
    expect(result.current.notices.some((n) => n.includes("沒有建立複本"))).toBe(true);
    expect(keys()).toEqual(before);
    expect(getProjectRepository().listProjects()).toHaveLength(1);
    // The pending edit is still queued and still protected by its draft.
    expect(
      getAutosaveQueue().getPending(b.project.id)?.operatingPlan.revenue.baselineVisitCount,
    ).toBe(1500);
    const draft = (await getDraft(b.project.id)) as ProjectDraft | null;
    expect(draft?.bundle.operatingPlan.revenue.baselineVisitCount).toBe(1500);
    expect(result.current.workspace!.bundle.operatingPlan.adoptedStaffingPlanId).toBe("sp-gone");

    await waitFor(() => expect(result.current.workspace!.saveStatus).toBe("saved"));
    const saved = stored(b.project.id)!;
    expect(saved.operatingPlan.revenue.baselineVisitCount).toBe(1500);
    expect(saved.operatingPlan.adoptedStaffingPlanId).toBe("sp-gone");
    expect(keys()).toEqual(before);
  });

  it("SP11 'save as copy' with a healthy adopted plan creates an independent copy with remapped ids", async () => {
    const plan = operating([planA({ replacedFixedCostIds: ["fc-pay"] })]);
    plan.adoptedStaffingPlanId = "sp-a";
    const b: ProjectBundle = { ...createProjectBundle(base), operatingPlan: plan };
    await commitProject(b, 0);
    const { result } = renderHook(() => useProjectWorkspaceState(b.project.id));
    await waitFor(() => expect(result.current.workspace).not.toBeNull());
    let copyId: string | null = null;
    await act(async () => {
      copyId = await result.current.workspace!.saveAsCopy();
    });
    expect(copyId).not.toBeNull();
    const copy = stored(copyId!)!.operatingPlan;
    expect(copy.staffingPlans[0]!.id).not.toBe("sp-a");
    expect(copy.adoptedStaffingPlanId).toBe(copy.staffingPlans[0]!.id);
    expect(copy.staffingPlans[0]!.replacedFixedCostIds).toEqual([
      copy.fixedCosts.find((f) => f.name === "人事")!.id,
    ]);
    expect(copy.staffingPlans[0]!.roles[0]!.id).not.toBe("r-1");
    expect(stored(b.project.id)!.operatingPlan).toEqual(plan);
  });

  async function renderList() {
    const rootRoute = createRootRoute();
    const listRoute = ProjectsIndexRoute.update({
      id: "/projects/",
      path: "/projects/",
      getParentRoute: () => rootRoute,
    } as never) as unknown as AnyRoute;
    const detail = createRoute({
      getParentRoute: () => rootRoute,
      path: "/projects/$projectId",
      component: () => null,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([listRoute, detail]),
      history: createMemoryHistory({ initialEntries: ["/projects"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    await screen.findAllByTestId("project-card");
  }
  async function duplicateFromList(clinicName: string) {
    fireEvent.keyDown(screen.getByRole("button", { name: `${clinicName} 操作` }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "複製專案" }));
  }

  it("SP12 the project list refuses a broken copy with a clear message and still copies a healthy project", async () => {
    const bad: ProjectBundle = {
      ...createProjectBundle({ clinicName: "異常診所", specialtyName: "牙科" }),
      operatingPlan: broken(),
    };
    const goodPlan = operating([planA({ replacedFixedCostIds: ["fc-pay"] })]);
    goodPlan.adoptedStaffingPlanId = "sp-a";
    const good: ProjectBundle = {
      ...createProjectBundle({ clinicName: "正常診所", specialtyName: "牙科" }),
      operatingPlan: goodPlan,
    };
    await commitProject(bad, 0);
    await commitProject(good, 0);
    const before = keys();
    const badStored = localStorage.getItem(projectKey(bad.project.id));
    await renderList();

    await duplicateFromList("異常診所");
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0]![0]).toContain("無法複製專案");
    expect(toast.success).not.toHaveBeenCalled();
    expect(keys()).toEqual(before);
    expect(localStorage.getItem(projectKey(bad.project.id))).toBe(badStored);
    expect(getProjectRepository().listProjects()).toHaveLength(2);
    expect(screen.getAllByTestId("project-card")).toHaveLength(2);

    await duplicateFromList("正常診所");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("已複製專案"));
    const all = getProjectRepository().listProjects();
    expect(all).toHaveLength(3);
    const copyId = all.find((p) => p.id !== bad.project.id && p.id !== good.project.id)!.id;
    const copy = stored(copyId)!.operatingPlan;
    expect(copy.adoptedStaffingPlanId).toBe(copy.staffingPlans[0]!.id);
    expect(copy.staffingPlans[0]!.id).not.toBe("sp-a");
    expect(copy.staffingPlans[0]!.replacedFixedCostIds).toEqual([
      copy.fixedCosts.find((f) => f.name === "人事")!.id,
    ]);
    expect(stored(good.project.id)!.operatingPlan).toEqual(goodPlan);
  });
});
