/** NF01–NF08: shared thousands-separated number input and its four panel consumers. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NumberInput } from "@/components/NumberInput";
import { BasicInfoPanel } from "@/components/workspace/BasicInfoPanel";
import { ExpenseModulePanel } from "@/components/workspace/ExpenseModulePanel";
import { OperatingPlanPanel } from "@/components/workspace/OperatingPlanPanel";
import { WorkingCapitalPanel } from "@/components/workspace/WorkingCapitalPanel";
import { useProjectWorkspaceState, WorkspaceContext } from "@/hooks/use-project-workspace";
import { resetDraftDbForTests } from "@/lib/projectDraftStore";
import { commitProject, createProjectBundle } from "@/lib/projectStore";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";

const input = (name = "金額") => screen.getByLabelText(name) as HTMLInputElement;
const change = (el: HTMLInputElement, value: string, caret?: number) =>
  fireEvent.change(el, {
    target: {
      value,
      ...(caret === undefined ? {} : { selectionStart: caret, selectionEnd: caret }),
    },
  });

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetDraftDbForTests();
});

describe("shared NumberInput thousands separators", () => {
  it("NF01 displays 1,200,000 while emitting the plain number 1200000", () => {
    const onValueChange = vi.fn();
    render(<NumberInput aria-label="金額" value={null} onValueChange={onValueChange} />);
    change(input(), "1200000");
    expect(input().value).toBe("1,200,000");
    expect(onValueChange).toHaveBeenLastCalledWith(1200000);
  });

  it("NF02 formats an existing value on load and on an external value update", () => {
    const view = render(<NumberInput aria-label="金額" value={1200000} onValueChange={() => {}} />);
    expect(input().value).toBe("1,200,000");
    view.rerender(<NumberInput aria-label="金額" value={7654321} onValueChange={() => {}} />);
    expect(input().value).toBe("7,654,321");
  });

  it("NF03 keeps the caret stable for insertion and deletion in the middle", () => {
    const onValueChange = vi.fn();
    render(<NumberInput aria-label="金額" value={1200000} onValueChange={onValueChange} />);
    const el = input();
    act(() => {
      el.focus();
      el.setSelectionRange(3, 3); // after the 2 in 1,200,000
    });
    change(el, "1,2900,000", 4);
    expect(el.value).toBe("12,900,000");
    expect(el.selectionStart).toBe(4); // immediately after the inserted 9
    expect(onValueChange).toHaveBeenLastCalledWith(12900000);

    change(el, "12,00,000", 3); // backspace over that 9
    expect(el.value).toBe("1,200,000");
    expect(el.selectionStart).toBe(3); // after the 2, before the following 0
    expect(onValueChange).toHaveBeenLastCalledWith(1200000);
  });

  it("NF04 pasted grouped text and ungrouped typing produce the same number", () => {
    const pasted = vi.fn();
    const typed = vi.fn();
    const view = render(<NumberInput aria-label="金額" value={null} onValueChange={pasted} />);
    change(input(), "1,200,000");
    expect(input().value).toBe("1,200,000");
    view.unmount();
    render(<NumberInput aria-label="金額" value={null} onValueChange={typed} />);
    change(input(), "1200000");
    expect(pasted).toHaveBeenLastCalledWith(1200000);
    expect(typed).toHaveBeenLastCalledWith(1200000);
  });

  it("NF05 preserves decimals, negative values, zero, blank/null and partial input", () => {
    const onValueChange = vi.fn();
    const view = render(
      <NumberInput aria-label="金額" value={1234567.8901} onValueChange={onValueChange} />,
    );
    expect(input().value).toBe("1,234,567.8901");
    change(input(), "1234.500");
    expect(input().value).toBe("1,234.500"); // typed precision and trailing zero stay visible
    expect(onValueChange).toHaveBeenLastCalledWith(1234.5);
    change(input(), "-1200000.5");
    expect(input().value).toBe("-1,200,000.5");
    expect(onValueChange).toHaveBeenLastCalledWith(-1200000.5);
    change(input(), "0");
    expect(onValueChange).toHaveBeenLastCalledWith(0);
    change(input(), "");
    expect(input().value).toBe("");
    expect(onValueChange).toHaveBeenLastCalledWith(null);
    change(input(), "-");
    expect(input().value).toBe("-");
    expect(onValueChange).toHaveBeenLastCalledWith(null);

    view.rerender(<NumberInput aria-label="金額" value={null} onValueChange={onValueChange} />);
    fireEvent.blur(input());
    expect(input().value).toBe("");
  });

  it("NF06 keeps suffix, disabled, invalid, placeholder and aria attributes compatible", () => {
    render(
      <NumberInput
        aria-label="承諾金額"
        aria-describedby="amount-hint"
        value={1200000}
        onValueChange={() => {}}
        suffix="NT$"
        disabled
        invalid
        placeholder="待補單價"
      />,
    );
    const el = input("承諾金額");
    expect(el.value).toBe("1,200,000");
    expect(el.disabled).toBe(true);
    expect(el.getAttribute("aria-invalid")).toBe("true");
    expect(el.getAttribute("aria-describedby")).toBe("amount-hint");
    expect(el.placeholder).toBe("待補單價");
    expect(screen.getByText("NT$")).toBeTruthy();
  });
});

type PanelKind = "basic" | "expense" | "operating" | "working";
function PanelHarness({ id, kind }: { id: string; kind: PanelKind }) {
  const { workspace } = useProjectWorkspaceState(id);
  if (!workspace) return null;
  return (
    <WorkspaceContext.Provider value={workspace}>
      {kind === "basic" && <BasicInfoPanel />}
      {kind === "expense" && <ExpenseModulePanel moduleGroup="M3_space" />}
      {kind === "operating" && <OperatingPlanPanel />}
      {kind === "working" && <WorkingCapitalPanel />}
    </WorkspaceContext.Provider>
  );
}

describe("NumberInput consumers", () => {
  it("NF07 BasicInfoPanel loads and saves a plain number but displays separators", async () => {
    const b = createProjectBundle({ projectName: "P", clinicName: "C", specialtyName: "牙科" });
    b.settings.spaceAreaPing = 1200000;
    await commitProject(b, 0);
    const view = render(<PanelHarness id={b.project.id} kind="basic" />);
    const el = input("預計坪數");
    expect(el.value).toBe("1,200,000");
    change(el, "1300000");
    expect(el.value).toBe("1,300,000");
    expect(
      JSON.parse(localStorage.getItem(`clinic_builder:v1:project:${b.project.id}`) ?? "{}"),
    ).toMatchObject({ settings: { spaceAreaPing: 1200000 } }); // debounce has not saved yet
    await act(async () => view.unmount()); // flushes the existing autosave queue
    const saved = JSON.parse(
      localStorage.getItem(`clinic_builder:v1:project:${b.project.id}`) ?? "{}",
    ) as { settings: { spaceAreaPing: number } };
    expect(saved.settings.spaceAreaPing).toBe(1300000);
    render(<PanelHarness id={b.project.id} kind="basic" />);
    expect(input("預計坪數").value).toBe("1,300,000");
  });

  it("NF08 ExpenseModulePanel, OperatingPlanPanel and WorkingCapitalPanel all use the same display", async () => {
    const base = { projectName: "P", clinicName: "C", specialtyName: "牙科" };
    const expense = createProjectBundle(base);
    const cat = SYSTEM_CATEGORIES.find((c) => c.code === "M3_RENOVATION")!;
    expense.items = [
      {
        id: "item-1",
        clinicProjectId: expense.project.id,
        expenseCategoryId: cat.id,
        moduleGroup: cat.moduleGroup,
        itemName: "裝潢",
        fundingNature: "one_time",
        quoteStatus: "estimated",
        quantity: 1,
        unit: "式",
        unitPrice: 1200000,
        sortOrder: 0,
      },
    ];
    await commitProject(expense, 0);
    const expenseView = render(<PanelHarness id={expense.project.id} kind="expense" />);
    expect(input("單價").value).toBe("1,200,000");
    expenseView.unmount();

    const operating = createProjectBundle(base);
    operating.operatingPlan.revenue.monthlyNhiRevenue = 1200000;
    await commitProject(operating, 0);
    const operatingView = render(<PanelHarness id={operating.project.id} kind="operating" />);
    expect(input("每月健保收入").value).toBe("1,200,000");
    operatingView.unmount();

    const working = createProjectBundle(base);
    working.settings.monthlyWorkingCapital = 1200000;
    await commitProject(working, 0);
    render(<PanelHarness id={working.project.id} kind="working" />);
    expect(input("每月週轉金").value).toBe("1,200,000");
  });
});
