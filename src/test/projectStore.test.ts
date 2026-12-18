import { describe, expect, it, beforeEach } from "vitest";
import { calculateProjectBudget } from "@/engine/budgetCalculator";
import {
  createProjectBundle,
  duplicateProjectBundle,
  INDEX_KEY,
  isItemFieldComplete,
  LocalStorageProjectRepository,
  projectKey,
} from "@/lib/projectStore";
import type { BudgetItem, ClinicSettings, ContingencyType } from "@/types/budget";

const base = { projectName: "P", clinicName: "C", specialtyName: "牙科" };

describe("project store", () => {
  beforeEach(() => localStorage.clear());

  it("new projects start with 3 months reserve, 10% contingency and a blank fixed amount", () => {
    const s = createProjectBundle(base).settings;
    expect([
      s.reserveMonths,
      s.contingencyType,
      s.contingencyPercentValue,
      s.contingencyFixedValue,
      s.contingencyBase,
    ]).toEqual([3, "percent", 10, null, "indicator_a_one_time"]);
  });

  it.each([
    {
      type: "percent" as const,
      value: 10,
      active: [10, null],
      totals: [100000, 130000, 10000, 140000, 155000],
    },
    {
      type: "fixed" as const,
      value: 300000,
      active: [null, 300000],
      totals: [100000, 130000, 300000, 430000, 445000],
    },
  ])("legacy $type settings migrate only their active value without changing A/S/B/C", (tc) => {
    const b = createProjectBundle(base);
    b.settings = {
      ...b.settings,
      contingencyType: tc.type,
      contingencyValue: tc.value,
      otherUnclassifiedFunds: 10000,
      monthlyWorkingCapital: 5000,
    };
    b.items = [
      {
        id: "one-time",
        clinicProjectId: b.project.id,
        expenseCategoryId: "sys-M3_RENOVATION",
        moduleGroup: "M3_space",
        itemName: "裝潢",
        fundingNature: "one_time",
        quoteStatus: "estimated",
        quantity: 1,
        unit: "式",
        unitPrice: 100000,
        sortOrder: 0,
      },
      {
        id: "deposit",
        clinicProjectId: b.project.id,
        expenseCategoryId: "sys-M3_DEPOSIT",
        moduleGroup: "M3_space",
        itemName: "押金",
        fundingNature: "deposit",
        quoteStatus: "estimated",
        quantity: 1,
        unit: "式",
        unitPrice: 20000,
        sortOrder: 1,
      },
    ];
    const legacySettings: Partial<ClinicSettings> = { ...b.settings };
    delete legacySettings.contingencyPercentValue;
    delete legacySettings.contingencyFixedValue;
    localStorage.setItem(
      projectKey(b.project.id),
      JSON.stringify({ ...b, settings: legacySettings as ClinicSettings }),
    );

    const repo = new LocalStorageProjectRepository(localStorage);
    const read = repo.getProject(b.project.id)!;
    expect([read.settings.contingencyPercentValue, read.settings.contingencyFixedValue]).toEqual(
      tc.active,
    );
    const result = calculateProjectBudget({
      settings: read.settings,
      categories: read.customCategories,
      items: read.items,
      fundingSources: read.fundingSources,
    });
    expect([
      result.oneTimeStartupCost,
      result.preOpeningCapitalRequired - result.contingencyAmount,
      result.contingencyAmount,
      result.preOpeningCapitalRequired,
      result.recommendedTotalFunding,
    ]).toEqual(tc.totals);

    const raw = JSON.parse(localStorage.getItem(projectKey(b.project.id))!) as {
      settings: Partial<ClinicSettings>;
    };
    expect(raw.settings.contingencyPercentValue).toBeUndefined();
    expect(raw.settings.contingencyFixedValue).toBeUndefined();
  });

  it("duplicating remaps ids and custom category refs, but never copies system categories", () => {
    const b = createProjectBundle(base);
    b.customCategories = [
      {
        id: "c1",
        clinicProjectId: b.project.id,
        moduleGroup: "M3_space",
        code: "X",
        name: "x",
        defaultFundingNature: "one_time",
        sortOrder: 1,
        isSystem: false,
      },
      {
        id: "sys-leak",
        clinicProjectId: null,
        moduleGroup: "M3_space",
        code: "S",
        name: "s",
        defaultFundingNature: "one_time",
        sortOrder: 1,
        isSystem: true,
      },
    ];
    const item = (id: string, cat: string): BudgetItem => ({
      id,
      clinicProjectId: b.project.id,
      expenseCategoryId: cat,
      moduleGroup: "M3_space",
      itemName: "a",
      fundingNature: "one_time",
      quoteStatus: "estimated",
      quantity: 1,
      unit: "式",
      unitPrice: 5,
      sortOrder: 10,
    });
    b.items = [item("i1", "c1"), item("i2", "sys-M3_DEPOSIT")];
    b.settings.reserveMonths = 6;
    const d = duplicateProjectBundle(b);
    expect(d.project.id).not.toBe(b.project.id);
    expect(d.customCategories).toHaveLength(1);
    expect(d.customCategories[0]?.id).not.toBe("c1");
    expect(d.items[0]?.expenseCategoryId).toBe(d.customCategories[0]?.id);
    expect(d.items[1]?.expenseCategoryId).toBe("sys-M3_DEPOSIT");
    expect(
      d.items.every((i) => i.clinicProjectId === d.project.id && i.id !== "i1" && i.id !== "i2"),
    ).toBe(true);
    expect(d.settings.reserveMonths).toBe(6);
  });

  it("deleting a project removes its key and index entry", () => {
    const repo = new LocalStorageProjectRepository(localStorage);
    const b = createProjectBundle(base);
    repo.saveProject(b);
    expect(localStorage.getItem(projectKey(b.project.id))).not.toBeNull();
    repo.deleteProject(b.project.id);
    expect(localStorage.getItem(projectKey(b.project.id))).toBeNull();
    expect(repo.listProjects()).toHaveLength(0);
  });

  it("backs up corrupt project data instead of crashing", () => {
    const repo = new LocalStorageProjectRepository(localStorage);
    localStorage.setItem(projectKey("bad"), "{not json");
    localStorage.setItem(INDEX_KEY, "garbage");
    expect(repo.getProject("bad")).toBeNull();
    expect(repo.listProjects()).toEqual([]);
    expect(Object.keys(localStorage).some((k) => k.includes("corrupt_backup"))).toBe(true);
  });

  it("a free (0-price) item is field-complete; a null price is not", () => {
    const ids = new Set(["c"]);
    const it0: BudgetItem = {
      id: "1",
      clinicProjectId: "p",
      expenseCategoryId: "c",
      moduleGroup: "M4_equipment",
      itemName: "贈品",
      fundingNature: "one_time",
      quoteStatus: "estimated",
      quantity: 1,
      unit: "台",
      unitPrice: 0,
      sortOrder: 1,
    };
    expect(isItemFieldComplete(it0, ids)).toBe(true);
    expect(isItemFieldComplete({ ...it0, unitPrice: null }, ids)).toBe(false);
    expect(isItemFieldComplete({ ...it0, quantity: 0 }, ids)).toBe(false);
  });
});
