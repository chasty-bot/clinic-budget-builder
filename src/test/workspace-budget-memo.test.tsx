import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { createProjectBundle, getProjectRepository } from "@/lib/projectStore";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import { useProjectWorkspaceState } from "@/hooks/use-project-workspace";

describe("workspace budget memo", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("WS01. renaming keeps the budget reference; changing a unit price recomputes it", () => {
    const cat = SYSTEM_CATEGORIES.find((c) => c.code === "M3_RENOVATION")!;
    const b = createProjectBundle({ projectName: "P", clinicName: "C", specialtyName: "牙科" });
    b.items = [
      {
        id: "item-1",
        clinicProjectId: b.project.id,
        expenseCategoryId: cat.id,
        moduleGroup: cat.moduleGroup,
        itemName: "裝潢",
        fundingNature: "one_time",
        quoteStatus: "estimated",
        quantity: 2,
        unit: "式",
        unitPrice: 1000,
        sortOrder: 0,
      },
    ];
    getProjectRepository().saveProject(b);
    const { result } = renderHook(() => useProjectWorkspaceState(b.project.id));
    const first = result.current.workspace!.budget;
    expect(first.oneTimeStartupCost).toBe(2000);

    act(() =>
      result.current.workspace!.update((x) => ({
        ...x,
        project: { ...x.project, projectName: "Renamed", notes: "n" },
      })),
    );
    expect(result.current.workspace!.bundle.project.projectName).toBe("Renamed");
    expect(result.current.workspace!.budget).toBe(first);

    act(() =>
      result.current.workspace!.update((x) => ({
        ...x,
        items: x.items.map((i) => ({ ...i, unitPrice: 1500 })),
      })),
    );
    const second = result.current.workspace!.budget;
    expect(second).not.toBe(first);
    expect(second.oneTimeStartupCost).toBe(3000);
  });
});
