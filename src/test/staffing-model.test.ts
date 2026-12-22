/** SM01–SM22: V1.1 staffing plan data model, pay mode, status rules, wages and safe duplication. */
import { beforeEach, describe, expect, it } from "vitest";
import {
  calculateStaffingPlan,
  calculateStaffingRole,
  calculateStaffingSummary,
  STAFFING_ISSUE_LABELS,
  validateReplacedFixedCostIds,
} from "@/engine/staffingCalculator";
import {
  createEmptyOperatingPlan,
  createStaffingPlan,
  createStaffingRole,
  duplicateOperatingPlan,
  INVALID_ADOPTED_STAFFING_PLAN_ID,
  MAX_STAFFING_PLANS,
  normalizeOperatingPlan,
} from "@/lib/operatingPlan";
import {
  commitProject,
  createProjectBundle,
  duplicateProjectBundle,
  INDEX_KEY,
  LocalStorageProjectRepository,
  ProjectDuplicationError,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import type {
  FixedCostItem,
  OperatingPlan,
  StaffingPlan,
  StaffingRole,
} from "@/types/operatingPlan";

const base = { clinicName: "C", specialtyName: "牙科" };
const repo = () => new LocalStorageProjectRepository(localStorage);
const SYS = SYSTEM_CATEGORIES.find((c) => c.code === "M3_RENOVATION")!;

const fixed = (): FixedCostItem[] => [
  { id: "fc-rent", name: "租金", monthlyAmount: 80000, notes: null, sortOrder: 0 },
  { id: "fc-pay", name: "人事", monthlyAmount: 300000, notes: null, sortOrder: 1 },
];
const role = (over: Partial<StaffingRole> = {}): StaffingRole => ({
  id: "r-1",
  name: "護理師",
  headcount: 2,
  monthlyWagePerPerson: 45000,
  ...over,
});
const staffingPlan = (over: Partial<StaffingPlan> = {}): StaffingPlan => ({
  id: "sp-a",
  name: "方案 A",
  roles: [role()],
  replacedFixedCostIds: [],
  hasReplacementReferenceError: false,
  ...over,
});
/** Revenue, costs and two staffing plans; the second is adopted and replaces 人事. */
const filled = (): OperatingPlan => ({
  revenue: { baselineVisitCount: 1200, monthlyNhiRevenue: 600000, monthlySelfPayRevenue: 250000 },
  fixedCosts: fixed(),
  variableCosts: {
    variableCostMode: "perVisit",
    monthlyVariableCost: 90000,
    variableCostPerVisit: 75,
  },
  staffingPayMode: "custom_staffing",
  staffingPlans: [
    staffingPlan({
      roles: [
        role({ id: "r-blank", name: "櫃檯", headcount: null, monthlyWagePerPerson: null }),
        role({ id: "r-none", name: "藥師", headcount: 0, monthlyWagePerPerson: null }),
      ],
    }),
    staffingPlan({
      id: "sp-b",
      name: "方案 B",
      roles: [
        role({ id: "r-nurse" }),
        role({ id: "r-free", name: "實習", headcount: 1, monthlyWagePerPerson: 0 }),
      ],
      replacedFixedCostIds: ["fc-pay"],
    }),
  ],
  adoptedStaffingPlanId: "sp-b",
});
const withPlan = (operatingPlan: OperatingPlan): ProjectBundle => ({
  ...createProjectBundle(base),
  operatingPlan,
});
const keys = () => Object.keys(localStorage).sort();
/** custom_staffing: wages count and at least one replaced fixed cost is required. */
const picked = (over: Partial<StaffingPlan> = {}) =>
  staffingPlan({ replacedFixedCostIds: ["fc-pay"], ...over });
const custom = (p: StaffingPlan, fc: FixedCostItem[] = fixed()) =>
  calculateStaffingPlan(p, fc, "custom_staffing");
const existing = (p: StaffingPlan, fc: FixedCostItem[] = fixed()) =>
  calculateStaffingPlan(p, fc, "existing_fixed_costs");

beforeEach(() => localStorage.clear());

describe("staffing plan normalization", () => {
  it("SM01 a plan stored before staffing existed gets [] and null, and keeps every other value", () => {
    const { staffingPlans: _s, adoptedStaffingPlanId: _a, ...legacy } = filled();
    const out = normalizeOperatingPlan(legacy);
    expect(out.staffingPlans).toEqual([]);
    expect(out.adoptedStaffingPlanId).toBeNull();
    expect(out.revenue).toEqual(filled().revenue);
    expect(out.fixedCosts).toEqual(filled().fixedCosts);
    expect(out.variableCosts).toEqual(filled().variableCosts);
    expect(createEmptyOperatingPlan().staffingPlans).toEqual([]);
    expect(createEmptyOperatingPlan().adoptedStaffingPlanId).toBeNull();
  });

  it("SM02 complete legal data is kept exactly, normalizing twice gives the same result, input is untouched", () => {
    const input = filled();
    const once = normalizeOperatingPlan(input);
    expect(once).toEqual(filled());
    expect(normalizeOperatingPlan(once)).toEqual(once);
    expect(input).toEqual(filled());
    expect(once.staffingPlans).not.toBe(input.staffingPlans);
  });

  it("SM03 damaged structure gets a safe shape; blank or unreadable numbers stay null, never 0", () => {
    for (const bad of [undefined, null, "x", { 0: staffingPlan() }, 3])
      expect(normalizeOperatingPlan({ staffingPlans: bad }).staffingPlans).toEqual([]);

    const out = normalizeOperatingPlan({
      staffingPlans: [
        null,
        7,
        { roles: "no" },
        {
          id: "sp-x",
          name: 5,
          roles: [
            null,
            { name: "A" },
            { id: "r-s", name: "B", headcount: "2", monthlyWagePerPerson: "0" },
            { id: "r-t", name: "C", headcount: true, monthlyWagePerPerson: Number.NaN },
            { id: "r-n", name: "D", headcount: -1, monthlyWagePerPerson: -5 },
            { id: "r-d", name: "E", headcount: 1.5, monthlyWagePerPerson: 0 },
            { id: "r-z", name: "F", headcount: 0, monthlyWagePerPerson: null },
          ],
        },
      ],
    }).staffingPlans;
    expect(out).toEqual([
      {
        id: "staffing-plan-0",
        name: "",
        roles: [],
        replacedFixedCostIds: [],
        hasReplacementReferenceError: false,
      },
      {
        id: "sp-x",
        name: "",
        roles: [
          { id: "staffing-role-1-0", name: "A", headcount: null, monthlyWagePerPerson: null },
          { id: "r-s", name: "B", headcount: null, monthlyWagePerPerson: null },
          { id: "r-t", name: "C", headcount: null, monthlyWagePerPerson: null },
          { id: "r-n", name: "D", headcount: -1, monthlyWagePerPerson: -5 },
          { id: "r-d", name: "E", headcount: 1.5, monthlyWagePerPerson: 0 },
          { id: "r-z", name: "F", headcount: 0, monthlyWagePerPerson: null },
        ],
        replacedFixedCostIds: [],
        hasReplacementReferenceError: false,
      },
    ]);
    // Kept-but-illegal numbers are rejected by the rules, not rewritten into legal ones.
    expect(custom(out[1]!).status).toBe("incomplete");
    // More than the limit is not truncated when read.
    const many = Array.from({ length: MAX_STAFFING_PLANS + 1 }, (_, i) =>
      staffingPlan({ id: `sp-${i}` }),
    );
    expect(normalizeOperatingPlan({ staffingPlans: many }).staffingPlans).toHaveLength(4);
  });

  it("SM04 a damaged replacement list keeps readable ids and raises the reference error; the flag is never cleared", () => {
    const read = (p: unknown) => normalizeOperatingPlan({ staffingPlans: [p] }).staffingPlans[0]!;
    const { replacedFixedCostIds: _r, hasReplacementReferenceError: _h, ...bare } = staffingPlan();
    expect(read(bare).replacedFixedCostIds).toEqual([]);
    expect(read(bare).hasReplacementReferenceError).toBe(false);

    const notArray = read({ ...bare, replacedFixedCostIds: "fc-rent" });
    expect([notArray.replacedFixedCostIds, notArray.hasReplacementReferenceError]).toEqual([
      [],
      true,
    ]);
    const mixed = read({ ...bare, replacedFixedCostIds: ["fc-rent", 3, "", null, "fc-pay"] });
    expect([mixed.replacedFixedCostIds, mixed.hasReplacementReferenceError]).toEqual([
      ["fc-rent", "fc-pay"],
      true,
    ]);
    // Unknown and repeated ids are kept for the rules to report; nothing is silently removed.
    const unknown = read(staffingPlan({ replacedFixedCostIds: ["gone", "fc-rent", "fc-rent"] }));
    expect(unknown.replacedFixedCostIds).toEqual(["gone", "fc-rent", "fc-rent"]);
    expect(unknown.hasReplacementReferenceError).toBe(false);

    const flagged = read(staffingPlan({ hasReplacementReferenceError: true }));
    expect(flagged.hasReplacementReferenceError).toBe(true);
    expect(read(flagged).hasReplacementReferenceError).toBe(true);
    expect(
      read({ ...bare, hasReplacementReferenceError: "true" }).hasReplacementReferenceError,
    ).toBe(false);
  });

  it("SM05 the adopted id is kept as stored: a dangling or damaged value is never turned into null or another plan", () => {
    const adoptedOf = (v: unknown, plans: unknown = [staffingPlan()]) =>
      normalizeOperatingPlan({ staffingPlans: plans, adoptedStaffingPlanId: v })
        .adoptedStaffingPlanId;
    expect(adoptedOf(undefined)).toBeNull();
    expect(adoptedOf(null)).toBeNull();
    expect(adoptedOf("sp-a")).toBe("sp-a");
    expect(adoptedOf("does-not-exist")).toBe("does-not-exist");
    for (const damaged of ["", 0, 5, true, { id: "sp-a" }, ["sp-a"]])
      expect(adoptedOf(damaged)).toBe(INVALID_ADOPTED_STAFFING_PLAN_ID);

    // The reserved id can never be a plan id, so a damaged adoption never matches a plan.
    const out = normalizeOperatingPlan({
      staffingPlans: [staffingPlan({ id: INVALID_ADOPTED_STAFFING_PLAN_ID })],
      adoptedStaffingPlanId: 5,
    });
    expect(out.staffingPlans[0]!.id).toBe("staffing-plan-0");
    expect(out.adoptedStaffingPlanId).toBe(INVALID_ADOPTED_STAFFING_PLAN_ID);
    expect(out.staffingPlans.some((p) => p.id === out.adoptedStaffingPlanId)).toBe(false);
    expect(createStaffingPlan("x").id).not.toBe(INVALID_ADOPTED_STAFFING_PLAN_ID);
    expect(createStaffingRole()).toEqual({
      id: expect.any(String),
      name: "",
      headcount: null,
      monthlyWagePerPerson: null,
    });
  });
});

describe("staffing plan status and wages", () => {
  it.each([
    { label: "headcount null", r: { headcount: null }, issues: ["headcount_blank"], wage: null },
    {
      label: "headcount 0 without a wage",
      r: { headcount: 0, monthlyWagePerPerson: null },
      issues: [],
      wage: 0,
    },
    { label: "headcount 0 with a wage", r: { headcount: 0 }, issues: [], wage: 0 },
    { label: "positive headcount and wage", r: {}, issues: [], wage: 90000 },
    {
      label: "positive headcount, blank wage",
      r: { monthlyWagePerPerson: null },
      issues: ["wage_blank"],
      wage: null,
    },
    {
      label: "negative headcount",
      r: { headcount: -1 },
      issues: ["headcount_invalid"],
      wage: null,
    },
    {
      label: "decimal headcount",
      r: { headcount: 1.5 },
      issues: ["headcount_invalid"],
      wage: null,
    },
    {
      label: "non-finite headcount",
      r: { headcount: Number.POSITIVE_INFINITY },
      issues: ["headcount_invalid"],
      wage: null,
    },
    {
      label: "negative wage",
      r: { monthlyWagePerPerson: -1 },
      issues: ["wage_invalid"],
      wage: null,
    },
    { label: "blank name", r: { name: "  " }, issues: ["name_blank"], wage: null },
  ])("SM06 role: $label", ({ r, issues, wage }) => {
    const out = calculateStaffingRole(role(r), "custom_staffing");
    expect(out.issues).toEqual(issues);
    expect(out.monthlyWage).toBe(wage);
    expect(out.hasZeroWage).toBe(false);
  });

  it("SM07 an explicit 0 wage is valid input with a warning; a blank wage is incomplete: the two never look alike", () => {
    const zero = custom(picked({ roles: [role({ monthlyWagePerPerson: 0 })] }));
    expect(zero.status).toBe("zero_wage_warning");
    expect(zero.hasZeroWageWarning).toBe(true);
    expect(zero.totalMonthlyWage).toBe(0);
    expect(zero.roles[0]!.monthlyWage).toBe(0);
    expect(zero.isUsable).toBe(true);

    const blank = custom(picked({ roles: [role({ monthlyWagePerPerson: null })] }));
    expect(blank.status).toBe("incomplete");
    expect(blank.issues).toEqual(["wage_blank"]);
    expect(blank.hasZeroWageWarning).toBe(false);
    expect(blank.totalMonthlyWage).toBeNull();
    expect(blank.totalHeadcount).toBeNull();
    expect(blank.roles[0]!.monthlyWage).toBeNull();
    expect(blank.isUsable).toBe(false);

    // 0 people = not hired: no wage is asked for.
    const none = custom(picked({ roles: [role({ headcount: 0, monthlyWagePerPerson: null })] }));
    expect(none.status).toBe("valid");
    expect(none.hasZeroWageWarning).toBe(false);
    expect(none.totalMonthlyWage).toBe(0);
  });

  it("SM08 incomplete together with a zero wage: main status incomplete, zero-wage warning kept, no total", () => {
    const out = custom(
      picked({
        roles: [
          role({ id: "a", monthlyWagePerPerson: 0 }),
          role({ id: "b", name: "醫師", headcount: 1, monthlyWagePerPerson: null }),
        ],
      }),
    );
    expect(out.status).toBe("incomplete");
    expect(out.hasZeroWageWarning).toBe(true);
    expect(out.issues).toEqual(["wage_blank"]);
    expect(out.totalMonthlyWage).toBeNull();
    expect(out.isUsable).toBe(false);
  });

  it("SM09 wages: headcount × wage per role, summed per plan; only complete role wage data gets a total", () => {
    const roles = [
      role({ id: "a", headcount: 2, monthlyWagePerPerson: 45000 }),
      role({ id: "b", name: "醫師", headcount: 1, monthlyWagePerPerson: 180000.5 }),
      role({ id: "c", name: "藥師", headcount: 0, monthlyWagePerPerson: null }),
    ];
    const ok = custom(picked({ roles }));
    expect(ok.status).toBe("valid");
    expect(ok.roles.map((r) => r.monthlyWage)).toEqual([90000, 180000.5, 0]);
    expect(ok.totalMonthlyWage).toBe(270000.5);
    expect(ok.totalHeadcount).toBe(3);

    // One blank role: the complete roles still show their own wage, but there is no plan total.
    const partial = custom(
      picked({ roles: [...roles, role({ id: "d", name: "櫃檯", headcount: null })] }),
    );
    expect(partial.roles.map((r) => r.monthlyWage)).toEqual([90000, 180000.5, 0, null]);
    expect(partial.totalMonthlyWage).toBeNull();

    // Shared by both modes: a plan needs a name and at least one role.
    for (const calc of [custom, existing]) {
      expect(calc(picked({ roles: [] })).issues).toEqual(["no_roles"]);
      expect(calc(picked({ name: " " })).issues).toEqual(["plan_name_blank"]);
    }
    const before = JSON.stringify(roles);
    calculateStaffingSummary({
      staffingPlans: [picked({ roles })],
      fixedCosts: fixed(),
      mode: "custom_staffing",
    });
    expect(JSON.stringify(roles)).toBe(before);
  });

  it("SM10 replacement references are compared by exact id: unknown, repeated and ambiguous ids are errors", () => {
    const fc = fixed();
    expect(validateReplacedFixedCostIds([], fc)).toEqual([]);
    expect(validateReplacedFixedCostIds([], [])).toEqual([]);
    expect(validateReplacedFixedCostIds(["fc-pay", "fc-rent"], fc)).toEqual([]);

    const codes = (ids: string[], list = fc) =>
      validateReplacedFixedCostIds(ids, list).map((e) => [e.code, e.fixedCostId]);
    expect(codes(["other-project-fc"])).toEqual([["not_found", "other-project-fc"]]);
    expect(codes(["fc-pay", "fc-pay", "fc-pay"])).toEqual([["duplicate", "fc-pay"]]);
    expect(codes(["fc-pay"], [...fc, { ...fc[1]!, name: "人事二" }])).toEqual([
      ["ambiguous", "fc-pay"],
    ]);
    // A name match is never enough.
    expect(codes(["人事"])).toEqual([["not_found", "人事"]]);
    expect(fc).toEqual(fixed());
  });
});

describe("staffing pay mode", () => {
  it("SM17 new projects and plans stored before the mode existed use existing_fixed_costs; a stored mode is kept", () => {
    expect(createEmptyOperatingPlan().staffingPayMode).toBe("existing_fixed_costs");
    expect(createProjectBundle(base).operatingPlan.staffingPayMode).toBe("existing_fixed_costs");

    const { staffingPayMode: _m, ...legacy } = filled();
    const out = normalizeOperatingPlan(legacy);
    expect(out.staffingPayMode).toBe("existing_fixed_costs");
    // Nothing else is touched by the upgrade.
    expect(out.staffingPlans).toEqual(filled().staffingPlans);
    expect(out.adoptedStaffingPlanId).toBe("sp-b");

    for (const bad of [null, 1, "", "custom", ["custom_staffing"], {}])
      expect(normalizeOperatingPlan({ ...legacy, staffingPayMode: bad }).staffingPayMode).toBe(
        "existing_fixed_costs",
      );
    for (const mode of ["existing_fixed_costs", "custom_staffing"] as const)
      expect(normalizeOperatingPlan({ ...legacy, staffingPayMode: mode }).staffingPayMode).toBe(
        mode,
      );
  });

  it("SM18 a copy keeps the mode, the wages and the replacement / adopted links, in either mode", () => {
    for (const mode of ["existing_fixed_costs", "custom_staffing"] as const) {
      const src: OperatingPlan = { ...filled(), staffingPayMode: mode };
      const out = duplicateOperatingPlan(src);
      if (!out.ok) throw new Error("copy failed");
      const copy = out.plan;
      expect(copy.staffingPayMode).toBe(mode);
      expect(
        copy.staffingPlans.map((p) => p.roles.map((r) => [r.headcount, r.monthlyWagePerPerson])),
      ).toEqual([
        [
          [null, null],
          [0, null],
        ],
        [
          [2, 45000],
          [1, 0],
        ],
      ]);
      expect(copy.staffingPlans[1]!.replacedFixedCostIds).toEqual([
        copy.fixedCosts.find((f) => f.name === "人事")!.id,
      ]);
      expect(copy.staffingPlans[1]!.hasReplacementReferenceError).toBe(false);
      expect(copy.adoptedStaffingPlanId).toBe(copy.staffingPlans[1]!.id);
      expect(copy.adoptedStaffingPlanId).not.toBe("sp-b");
      expect(src).toEqual({ ...filled(), staffingPayMode: mode });
    }
    const viaBundle = duplicateProjectBundle(
      withPlan({ ...filled(), staffingPayMode: "custom_staffing" }),
    );
    expect(viaBundle.operatingPlan.staffingPayMode).toBe("custom_staffing");
  });

  it("SM19 existing_fixed_costs: wages take no part: blank and 0 are both complete, with no zero-wage warning and no wage total", () => {
    for (const wage of [null, 0, 45000]) {
      const out = existing(staffingPlan({ roles: [role({ monthlyWagePerPerson: wage })] }));
      expect(out.status).toBe("valid");
      expect(out.issues).toEqual([]);
      expect(out.hasZeroWageWarning).toBe(false);
      expect(out.roles[0]!.hasZeroWage).toBe(false);
      expect(out.isUsable).toBe(true);
      expect(out.totalHeadcount).toBe(2);
      // Plan wages are not used in this mode, so no wage amount is produced.
      expect(out.totalMonthlyWage).toBeNull();
      expect(out.roles[0]!.monthlyWage).toBeNull();
    }
    // Headcount and names still count.
    expect(existing(staffingPlan({ roles: [role({ headcount: null })] })).issues).toEqual([
      "headcount_blank",
    ]);
    expect(existing(staffingPlan({ roles: [role({ headcount: 1.5 })] })).issues).toEqual([
      "headcount_invalid",
    ]);
    expect(existing(staffingPlan({ roles: [role({ name: "" })] })).issues).toEqual(["name_blank"]);
  });

  it("SM20 existing_fixed_costs: replacement picks and the reference-error flag are ignored and left untouched", () => {
    const blankAmount: FixedCostItem[] = [{ ...fixed()[0]!, monthlyAmount: null }, fixed()[1]!];
    for (const over of [
      { replacedFixedCostIds: [] },
      { replacedFixedCostIds: ["gone"] },
      { replacedFixedCostIds: ["fc-pay", "fc-pay"] },
      { replacedFixedCostIds: ["fc-rent"] },
      { replacedFixedCostIds: ["fc-pay"], hasReplacementReferenceError: true },
    ] satisfies Partial<StaffingPlan>[]) {
      const plan = staffingPlan(over);
      const snapshot = JSON.stringify(plan);
      const out = existing(plan, blankAmount);
      expect(out.status).toBe("valid");
      expect(out.replacementErrors).toEqual([]);
      expect(out.isUsable).toBe(true);
      expect(JSON.stringify(plan)).toBe(snapshot);
    }
  });

  it("SM21 custom_staffing: at least one valid, unrepeated replaced fixed cost with a filled amount is required", () => {
    const fc = fixed();
    const ok = custom(picked({ replacedFixedCostIds: ["fc-pay", "fc-rent"] }), fc);
    expect(ok.status).toBe("valid");
    expect(ok.isUsable).toBe(true);

    const empty = custom(staffingPlan(), fc);
    expect(empty.status).toBe("incomplete");
    expect(empty.issues).toEqual(["replacement_missing"]);
    expect(empty.totalMonthlyWage).toBe(90000);
    expect(empty.isUsable).toBe(false);

    const dangling = custom(picked({ replacedFixedCostIds: ["gone"] }), fc);
    expect(dangling.issues).toEqual(["replacement_invalid"]);
    expect(dangling.replacementErrors.map((e) => e.code)).toEqual(["not_found"]);
    expect(dangling.isUsable).toBe(false);

    const repeated = custom(picked({ replacedFixedCostIds: ["fc-pay", "fc-pay"] }), fc);
    expect(repeated.issues).toEqual(["replacement_invalid"]);
    expect(repeated.replacementErrors.map((e) => e.code)).toEqual(["duplicate"]);
    expect(repeated.isUsable).toBe(false);

    // The flag alone blocks the plan, whatever the list holds.
    const flagged = custom(picked({ hasReplacementReferenceError: true }), fc);
    expect(flagged.status).toBe("incomplete");
    expect(flagged.issues).toEqual(["replacement_reference_error"]);
    expect(flagged.replacementErrors.map((e) => e.code)).toEqual(["reference_error_unresolved"]);
    expect(flagged.isUsable).toBe(false);
    expect(custom(staffingPlan({ hasReplacementReferenceError: true }), fc).issues).toEqual([
      "replacement_reference_error",
      "replacement_missing",
    ]);

    // A replaced fixed cost whose amount is blank: incomplete, with its own message.
    const blank = custom(picked(), [fc[0]!, { ...fc[1]!, monthlyAmount: null }]);
    expect(blank.status).toBe("incomplete");
    expect(blank.issues).toEqual(["replacement_amount_blank"]);
    expect(STAFFING_ISSUE_LABELS.replacement_amount_blank).toBe("替代固定成本金額未填");
    expect(blank.totalMonthlyWage).toBe(90000);
    expect(blank.isUsable).toBe(false);
    // A blank amount on a fixed cost that is not replaced does not matter here.
    expect(custom(picked(), [{ ...fc[0]!, monthlyAmount: null }, fc[1]!]).status).toBe("valid");
    // Explicit 0 is a filled amount; a negative one is not usable.
    expect(custom(picked(), [fc[0]!, { ...fc[1]!, monthlyAmount: 0 }]).status).toBe("valid");
    expect(custom(picked(), [fc[0]!, { ...fc[1]!, monthlyAmount: -1 }]).issues).toEqual([
      "replacement_amount_invalid",
    ]);
    expect(fc).toEqual(fixed());
  });

  it("薪酬總額獨立於替代項目完整度，所有替代異常仍阻止正式使用", () => {
    const fc = fixed();
    const cases = [
      custom(staffingPlan()),
      custom(picked({ replacedFixedCostIds: ["gone"] })),
      custom(picked({ replacedFixedCostIds: ["fc-pay", "fc-pay"] })),
      custom(picked({ hasReplacementReferenceError: true })),
      custom(picked(), [fc[0]!, { ...fc[1]!, monthlyAmount: null }]),
      custom(picked(), [fc[0]!, { ...fc[1]!, monthlyAmount: -1 }]),
      custom(picked(), [...fc, { ...fc[1]! }]),
    ];
    for (const out of cases) {
      expect(out.totalMonthlyWage).toBe(90000);
      expect(out.status).toBe("incomplete");
      expect(out.issues.length).toBeGreaterThan(0);
      expect(out.isUsable).toBe(false);
    }
  });

  it("薪酬不完整不產生部分合計，零薪酬與不聘用仍可合計", () => {
    for (const r of [
      role({ name: " " }),
      role({ headcount: null }),
      role({ headcount: -1 }),
      role({ headcount: 1.5 }),
      role({ headcount: Infinity }),
      role({ monthlyWagePerPerson: null }),
      role({ monthlyWagePerPerson: -1 }),
      role({ monthlyWagePerPerson: NaN }),
      role({ monthlyWagePerPerson: Infinity }),
    ]) {
      const out = custom(staffingPlan({ roles: [role({ id: "filled" }), r] }));
      expect(out.totalMonthlyWage).toBeNull();
      expect(out.status).toBe("incomplete");
      expect(out.isUsable).toBe(false);
    }
    expect(custom(staffingPlan({ roles: [] })).totalMonthlyWage).toBeNull();
    const zero = custom(staffingPlan({ roles: [role({ monthlyWagePerPerson: 0 })] }));
    expect(zero.totalMonthlyWage).toBe(0);
    expect(zero.hasZeroWageWarning).toBe(true);
    expect(zero.status).toBe("incomplete");
    expect(zero.isUsable).toBe(false);
    const none = custom(
      staffingPlan({ roles: [role({ headcount: 0, monthlyWagePerPerson: null })] }),
    );
    expect(none.totalMonthlyWage).toBe(0);
    expect(none.hasZeroWageWarning).toBe(false);
    expect(none.status).toBe("incomplete");
    expect(none.isUsable).toBe(false);
    expect(existing(staffingPlan()).totalMonthlyWage).toBeNull();
    // A blank plan name still blocks use, but does not invalidate complete role wages.
    const unnamed = custom(picked({ name: " " }));
    expect(unnamed.totalMonthlyWage).toBe(90000);
    expect(unnamed.issues).toEqual(["plan_name_blank"]);
    expect(unnamed.isUsable).toBe(false);
  });

  it("SM22 any fixed cost can be the replaced one, whatever it is called", () => {
    const fc: FixedCostItem[] = ["租金", "人事", "水電", "軟體訂閱", "其他"].map((name, i) => ({
      id: `fc-${i}`,
      name,
      monthlyAmount: 1000 * (i + 1),
      notes: null,
      sortOrder: i,
    }));
    for (const f of fc)
      expect(custom(picked({ replacedFixedCostIds: [f.id] }), fc).status).toBe("valid");
    expect(custom(picked({ replacedFixedCostIds: fc.map((f) => f.id) }), fc).isUsable).toBe(true);
  });
});

describe("staffing plans in a duplicated project", () => {
  function sourceBundle(): ProjectBundle {
    const b = withPlan(filled());
    b.customCategories = [
      {
        id: "cus-1",
        clinicProjectId: b.project.id,
        moduleGroup: "M3_space",
        code: "X",
        name: "自訂",
        defaultFundingNature: "one_time",
        sortOrder: 1,
        isSystem: false,
      },
    ];
    b.disabledCategoryIds = [SYS.id, "cus-1"];
    b.items = ["cus-1", SYS.id].map((expenseCategoryId, i) => ({
      id: `item-${i}`,
      clinicProjectId: b.project.id,
      expenseCategoryId,
      moduleGroup: "M3_space",
      itemName: "a",
      fundingNature: "one_time" as const,
      quoteStatus: "estimated" as const,
      quantity: 1,
      unit: "式",
      unitPrice: 5,
      sortOrder: i,
    }));
    b.fundingSources = [
      {
        id: "fund-1",
        clinicProjectId: b.project.id,
        sourceName: "自有",
        fundingType: "equity_owner",
        committedAmount: 100,
      },
    ];
    return b;
  }

  it("SM11 every project-owned id is rebuilt, sys-* is kept, and replaced / adopted links point at the new ids", () => {
    const src = sourceBundle();
    const snapshot = JSON.stringify(src);
    const copy = duplicateProjectBundle(src);
    const op = copy.operatingPlan;

    expect(copy.project.id).not.toBe(src.project.id);
    expect(copy.settings.id).not.toBe(src.settings.id);
    expect(copy.customCategories[0]!.id).not.toBe("cus-1");
    expect(copy.items.map((i) => i.expenseCategoryId)).toEqual([
      copy.customCategories[0]!.id,
      SYS.id,
    ]);
    expect(copy.disabledCategoryIds).toEqual([SYS.id, copy.customCategories[0]!.id]);

    const [rent, pay] = op.fixedCosts;
    expect(op.fixedCosts.map((f) => f.name)).toEqual(["租金", "人事"]);
    const [a, b] = op.staffingPlans;
    expect([a!.name, b!.name]).toEqual(["方案 A", "方案 B"]);
    expect(b!.replacedFixedCostIds).toEqual([pay!.id]);
    expect(a!.replacedFixedCostIds).toEqual([]);
    expect(op.adoptedStaffingPlanId).toBe(b!.id);
    expect([a!.hasReplacementReferenceError, b!.hasReplacementReferenceError]).toEqual([
      false,
      false,
    ]);

    const newIds = [
      copy.project.id,
      copy.settings.id,
      rent!.id,
      pay!.id,
      ...op.staffingPlans.map((p) => p.id),
      ...op.staffingPlans.flatMap((p) => p.roles.map((r) => r.id)),
      ...copy.customCategories.map((c) => c.id),
      ...copy.items.map((i) => i.id),
      ...copy.fundingSources.map((f) => f.id),
    ];
    expect(new Set(newIds).size).toBe(newIds.length);
    expect(newIds).not.toContain(INVALID_ADOPTED_STAFFING_PLAN_ID);
    const serialized = JSON.stringify(copy);
    const oldIds = [
      src.project.id,
      src.settings.id,
      "fc-rent",
      "fc-pay",
      "sp-a",
      "sp-b",
      "r-blank",
      "r-none",
      "r-nurse",
      "r-free",
      "cus-1",
      "item-0",
      "item-1",
      "fund-1",
    ];
    for (const old of oldIds) expect(serialized).not.toContain(`"${old}"`);
    expect(serialized).toContain(`"${SYS.id}"`);

    // null and 0 survive as themselves.
    expect(a!.roles.map((r) => [r.name, r.headcount, r.monthlyWagePerPerson])).toEqual([
      ["櫃檯", null, null],
      ["藥師", 0, null],
    ]);
    expect(b!.roles.map((r) => [r.name, r.headcount, r.monthlyWagePerPerson])).toEqual([
      ["護理師", 2, 45000],
      ["實習", 1, 0],
    ]);
    expect(JSON.stringify(src)).toBe(snapshot);
  });

  it("SM12 the copy and the original share nothing", () => {
    const src = sourceBundle();
    const copy = duplicateProjectBundle(src);
    copy.operatingPlan.staffingPlans[1]!.roles[0]!.headcount = 9;
    copy.operatingPlan.staffingPlans[1]!.replacedFixedCostIds.push("x");
    copy.operatingPlan.staffingPlans.pop();
    copy.operatingPlan.adoptedStaffingPlanId = null;
    expect(src.operatingPlan).toEqual(filled());

    const copy2 = duplicateProjectBundle(src);
    src.operatingPlan.staffingPlans[0]!.name = "changed";
    src.operatingPlan.staffingPlans[1]!.roles = [];
    expect(copy2.operatingPlan.staffingPlans.map((p) => p.name)).toEqual(["方案 A", "方案 B"]);
    expect(copy2.operatingPlan.staffingPlans[1]!.roles).toHaveLength(2);
  });

  it("SM13 a replaced id that cannot be mapped is left out and the plan is flagged, never left looking normal", () => {
    const plan = filled();
    plan.adoptedStaffingPlanId = null;
    plan.staffingPlans[1]!.replacedFixedCostIds = ["fc-pay", "gone", "fc-rent"];
    const copy = duplicateProjectBundle(withPlan(plan)).operatingPlan;
    const [rent, pay] = copy.fixedCosts;
    expect(copy.staffingPlans[1]!.replacedFixedCostIds).toEqual([pay!.id, rent!.id]);
    expect(copy.staffingPlans[1]!.hasReplacementReferenceError).toBe(true);
    expect(copy.staffingPlans[0]!.hasReplacementReferenceError).toBe(false);
    expect(JSON.stringify(copy)).not.toContain("gone");
    expect(custom(copy.staffingPlans[1]!, copy.fixedCosts).isUsable).toBe(false);
    // The source keeps its own (still dangling) list and its own flag.
    expect(plan.staffingPlans[1]!.replacedFixedCostIds).toEqual(["fc-pay", "gone", "fc-rent"]);
    expect(plan.staffingPlans[1]!.hasReplacementReferenceError).toBe(false);

    // Two source fixed costs sharing one id: the link is not unique, so it is dropped and flagged.
    const twins = filled();
    twins.adoptedStaffingPlanId = null;
    twins.fixedCosts.push({ ...twins.fixedCosts[1]!, name: "人事二" });
    const twinCopy = duplicateProjectBundle(withPlan(twins)).operatingPlan;
    expect(twinCopy.staffingPlans[1]!.replacedFixedCostIds).toEqual([]);
    expect(twinCopy.staffingPlans[1]!.hasReplacementReferenceError).toBe(true);
    expect(new Set(twinCopy.fixedCosts.map((f) => f.id)).size).toBe(3);

    // A flag already raised on the source stays raised on the copy.
    const flagged = filled();
    flagged.staffingPlans[0]!.hasReplacementReferenceError = true;
    expect(
      duplicateProjectBundle(withPlan(flagged)).operatingPlan.staffingPlans[0]!
        .hasReplacementReferenceError,
    ).toBe(true);

    // An adopted plan with a lost replacement still copies, adopted and flagged.
    const adoptedBroken = filled();
    adoptedBroken.staffingPlans[1]!.replacedFixedCostIds = ["gone"];
    const ab = duplicateProjectBundle(withPlan(adoptedBroken)).operatingPlan;
    expect(ab.adoptedStaffingPlanId).toBe(ab.staffingPlans[1]!.id);
    expect(ab.staffingPlans[1]!.hasReplacementReferenceError).toBe(true);
  });

  it.each([
    { label: "points at no plan", adopted: "sp-gone", dup: false, reason: "adopted_plan_missing" },
    {
      label: "is the reserved damaged value",
      adopted: INVALID_ADOPTED_STAFFING_PLAN_ID,
      dup: false,
      reason: "adopted_plan_missing",
    },
    { label: "matches two plans", adopted: "sp-b", dup: true, reason: "adopted_plan_ambiguous" },
  ])(
    "SM14 when the adopted id $label the whole copy fails and nothing is written",
    async ({ adopted, dup, reason }) => {
      const plan = filled();
      plan.adoptedStaffingPlanId = adopted;
      if (dup) plan.staffingPlans.push(staffingPlan({ id: "sp-b", name: "重複" }));
      const src = withPlan(plan);
      expect(await commitProject(src, 0, repo())).toEqual({ status: "success", savedVersion: 1 });
      const before = keys();
      const storedBefore = localStorage.getItem(projectKey(src.project.id));
      const indexBefore = localStorage.getItem(INDEX_KEY);

      expect(duplicateOperatingPlan(plan)).toEqual({ ok: false, reason });
      let thrown: unknown = null;
      try {
        duplicateProjectBundle(repo().getProject(src.project.id)!);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(ProjectDuplicationError);
      expect((thrown as ProjectDuplicationError).reason).toBe(reason);
      expect((thrown as Error).message).toContain("沒有建立複本");

      expect(keys()).toEqual(before);
      expect(localStorage.getItem(projectKey(src.project.id))).toBe(storedBefore);
      expect(localStorage.getItem(INDEX_KEY)).toBe(indexBefore);
      expect(repo().listProjects()).toHaveLength(1);
      // The source keeps its adopted id as it was.
      expect(repo().getProject(src.project.id)!.operatingPlan.adoptedStaffingPlanId).toBe(adopted);
    },
  );

  it("SM15 a project stored before staffing existed still duplicates, with [] and null", () => {
    const b = withPlan(filled());
    const { staffingPlans: _s, adoptedStaffingPlanId: _a, ...legacyPlan } = b.operatingPlan;
    localStorage.setItem(
      projectKey(b.project.id),
      JSON.stringify({ ...b, operatingPlan: legacyPlan, version: 2 }),
    );
    const loaded = repo().getProject(b.project.id)!;
    expect(loaded.operatingPlan.staffingPlans).toEqual([]);
    expect(loaded.operatingPlan.adoptedStaffingPlanId).toBeNull();
    // Reading alone does not rewrite the stored project.
    expect(
      JSON.parse(localStorage.getItem(projectKey(b.project.id))!).operatingPlan,
    ).not.toHaveProperty("staffingPlans");
    const copy = duplicateProjectBundle(loaded);
    expect(copy.operatingPlan.staffingPlans).toEqual([]);
    expect(copy.operatingPlan.adoptedStaffingPlanId).toBeNull();
    expect(copy.operatingPlan.revenue).toEqual(filled().revenue);
    expect(copy.operatingPlan.fixedCosts.map((f) => [f.name, f.monthlyAmount])).toEqual([
      ["租金", 80000],
      ["人事", 300000],
    ]);
  });

  it("SM16 saved staffing plans reload exactly: blank stays null, explicit 0 stays 0, a dangling adopted id stays", async () => {
    const plan = filled();
    plan.adoptedStaffingPlanId = "sp-gone";
    const b = withPlan(plan);
    expect(await commitProject(b, 0, repo())).toEqual({ status: "success", savedVersion: 1 });
    const reloaded = repo().getProject(b.project.id)!.operatingPlan;
    expect(reloaded).toEqual(plan);
    expect(reloaded.adoptedStaffingPlanId).toBe("sp-gone");
    const [blank, none] = reloaded.staffingPlans[0]!.roles;
    expect([blank!.headcount, blank!.monthlyWagePerPerson]).toEqual([null, null]);
    expect([none!.headcount, none!.monthlyWagePerPerson]).toEqual([0, null]);
    expect(reloaded.staffingPlans[1]!.roles[1]!.monthlyWagePerPerson).toBe(0);
    const results = calculateStaffingSummary({ ...reloaded, mode: reloaded.staffingPayMode }).plans;
    expect(results.map((r) => r.status)).toEqual(["incomplete", "zero_wage_warning"]);
  });
});
