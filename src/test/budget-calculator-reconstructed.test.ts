/**
 * RECONSTRUCTED Phase 1A tests TC01–TC08 (the original Deno scripts could not be recovered).
 * Expected values come from the owner-approved formulas (方案 B):
 *   A = one_time; S = A + deposit + prepaid + initial_inventory + other_pre_opening + otherUnclassifiedFunds
 *   contingency = fixed | A×% | S×%;  B = S + contingency;  C = B + monthlyWorkingCapital × reserveMonths
 */
import { describe, expect, it } from "vitest";
import { calculateProjectBudget } from "@/engine/budgetCalculator";
import type {
  BudgetItem,
  ClinicSettings,
  FundingNature,
  FundingSource,
  QuoteStatus,
} from "@/types/budget";

const settings = (o: Partial<ClinicSettings> = {}): ClinicSettings => ({
  id: "s",
  clinicProjectId: "p",
  spaceAreaPing: null,
  examRoomsCount: null,
  staffCount: null,
  monthlyWorkingCapital: null,
  reserveMonths: 3,
  contingencyType: "percent",
  contingencyPercentValue: 10,
  contingencyFixedValue: null,
  contingencyValue: 10,
  contingencyBase: "indicator_a_one_time",
  otherUnclassifiedFunds: null,
  ...o,
});
let n = 0;
const item = (
  quantity: number | null,
  unitPrice: number | null,
  o: { nature?: FundingNature; quote?: QuoteStatus; id?: string } = {},
): BudgetItem => ({
  id: o.id ?? `i${++n}`,
  clinicProjectId: "p",
  expenseCategoryId: "sys-x",
  moduleGroup: "M3_space",
  itemName: "項目",
  fundingNature: o.nature ?? "one_time",
  quoteStatus: o.quote ?? "estimated",
  quantity,
  unit: "式",
  unitPrice,
  sortOrder: n,
});
const fund = (
  fundingType: FundingSource["fundingType"],
  committedAmount: number,
): FundingSource => ({
  id: `f${++n}`,
  clinicProjectId: "p",
  sourceName: "x",
  fundingType,
  committedAmount,
});
const calc = (
  items: BudgetItem[],
  s: Partial<ClinicSettings> = {},
  fundingSources: FundingSource[] = [],
) => calculateProjectBudget({ settings: settings(s), categories: [], items, fundingSources });

const mixed = () => [
  item(1, 100000, { nature: "one_time" }),
  item(1, 20000, { nature: "deposit" }),
  item(1, 10000, { nature: "prepaid" }),
  item(1, 5000, { nature: "initial_inventory" }),
  item(1, 3000, { nature: "other_pre_opening" }),
];
const mixedSettings = {
  otherUnclassifiedFunds: 2000,
  monthlyWorkingCapital: 50000,
  reserveMonths: 3,
};

describe("Phase 1A reconstructed (TC01–TC08)", () => {
  it("TC01 fixed-point precision: 0.1 + 0.2 = 0.3 and 19.99 × 3 = 59.97 exactly", () => {
    expect(calc([item(1, 0.1), item(1, 0.2)]).oneTimeStartupCost).toBe(0.3);
    expect(calc([item(3, 19.99)]).items[0]?.subtotal).toBe(59.97);
  });

  it("TC02 deposit / prepaid / inventory stay out of A; contingency in B; working capital only in C", () => {
    const r = calc(mixed(), mixedSettings);
    expect(r.oneTimeStartupCost).toBe(100000); // A
    expect([
      r.depositTotal,
      r.prepaidTotal,
      r.initialInventoryTotal,
      r.otherPreOpeningTotal,
    ]).toEqual([20000, 10000, 5000, 3000]);
    expect(r.contingencyAmount).toBe(10000); // 10% × A
    expect(r.preOpeningCapitalRequired).toBe(150000); // B = S 140000 + 10000
    expect(r.workingCapitalTotal).toBe(150000);
    expect(r.recommendedTotalFunding).toBe(300000); // C = B + WC (contingency not added twice)
  });

  it("TC03 fixed vs percent contingency and both percent bases", () => {
    expect(
      calc(mixed(), {
        ...mixedSettings,
        contingencyType: "fixed",
        contingencyFixedValue: 25000,
      }).preOpeningCapitalRequired,
    ).toBe(165000);
    const onS = calc(mixed(), { ...mixedSettings, contingencyBase: "indicator_b_pre_opening" });
    expect(onS.contingencyBaseAmount).toBe(140000);
    expect(onS.contingencyAmount).toBe(14000);
    expect(onS.preOpeningCapitalRequired).toBe(154000);
    expect(onS.recommendedTotalFunding).toBe(304000);
    const onA = calc(mixed(), mixedSettings);
    expect(onA.contingencyBaseAmount).toBe(100000);
  });

  it("TC04 funding sources never reduce A/B/C; gap, balance and surplus", () => {
    const balanced = calc(mixed(), mixedSettings, [
      fund("equity_owner", 200000),
      fund("bank_loan", 100000),
    ]);
    expect([
      balanced.oneTimeStartupCost,
      balanced.preOpeningCapitalRequired,
      balanced.recommendedTotalFunding,
    ]).toEqual([100000, 150000, 300000]);
    expect(balanced.fundingGapStatus).toBe("balanced");
    const short = calc(mixed(), mixedSettings, [fund("equity_owner", 250000)]);
    expect([short.fundingGapStatus, short.fundingGap]).toEqual(["shortfall", 50000]);
    const surplus = calc(mixed(), mixedSettings, [
      fund("equity_owner", 250000),
      fund("bank_loan", 100000),
    ]);
    expect([surplus.fundingGapStatus, surplus.fundingSurplus]).toEqual(["surplus", 50000]);
  });

  it("TC05 add / edit / duplicate / delete recalculate the totals", () => {
    const x = item(1, 1000, { id: "x" });
    let items = [x];
    expect(calc(items).oneTimeStartupCost).toBe(1000);
    items = [...items, item(2, 500, { id: "y" })];
    expect(calc(items).oneTimeStartupCost).toBe(2000);
    items = items.map((i) => (i.id === "y" ? { ...i, quantity: 3 } : i));
    expect(calc(items).oneTimeStartupCost).toBe(2500);
    items = [...items, { ...x, id: "x2" }];
    expect(calc(items).oneTimeStartupCost).toBe(3500);
    items = items.filter((i) => i.id !== "y");
    expect(calc(items).oneTimeStartupCost).toBe(2000);
  });

  it("TC06 quote status and completion are independent; 0-price gift ≠ null price", () => {
    const r = calc([
      item(10, 1000, { id: "a", quote: "estimated" }),
      item(1, 0, { id: "b", quote: "confirmed" }),
      item(1, null, { id: "c", quote: "confirmed" }),
    ]);
    const byId = (id: string) => r.items.find((i) => i.id === id);
    expect(r.oneTimeStartupCost).toBe(10000);
    expect(r.quoteBreakdown.estimatedAmount).toBe(10000);
    expect(r.quoteBreakdown.confirmedAmount).toBe(0); // b contributes NT$0, c contributes nothing
    expect(byId("b")?.isFilled).toBe(true);
    expect(byId("c")?.isFilled).toBe(false);
    const validConfirmed = r.items.filter((i) => i.quoteStatus === "confirmed" && i.isFilled);
    const missingPrice = r.items.filter((i) => i.unitPrice === null);
    expect(validConfirmed.map((i) => i.id)).toEqual(["b"]);
    expect(missingPrice.map((i) => i.id)).toEqual(["c"]);
    expect([r.filledItemCount, r.totalItemCount]).toEqual([2, 3]);
    expect(r.unfilledItemIds).toEqual(["c"]);
  });

  it("TC07 negative quantity / price, NaN and Infinity are never complete and never pollute A/B/C", () => {
    const r = calc(
      [
        item(1, 1000, { id: "ok" }),
        item(-2, 100, { id: "negQty" }),
        item(1, -500, { id: "negPrice" }),
        item(Number.NaN, 100, { id: "nan" }),
        item(1, Number.POSITIVE_INFINITY, { id: "inf" }),
      ],
      { monthlyWorkingCapital: 0 },
    );
    for (const id of ["negQty", "negPrice", "nan", "inf"])
      expect(r.items.find((i) => i.id === id)?.isFilled).toBe(false);
    expect(r.items.find((i) => i.id === "ok")?.isFilled).toBe(true);
    expect(r.oneTimeStartupCost).toBe(1000);
    expect(r.preOpeningCapitalRequired).toBe(1100);
    expect(r.recommendedTotalFunding).toBe(1100);
    for (const v of [r.oneTimeStartupCost, r.preOpeningCapitalRequired, r.recommendedTotalFunding])
      expect(Number.isFinite(v) && v >= 0).toBe(true);
    for (const id of ["negQty", "negPrice", "nan", "inf"])
      expect(r.validationIssues.some((i) => i.itemId === id && i.severity === "error")).toBe(true);
    // raw inputs are kept; only the sanitized copy is zeroed
    expect(r.items.find((i) => i.id === "negQty")?.quantity).toBe(-2);
    expect(r.items.find((i) => i.id === "negQty")?.sanitizedQuantity).toBe(0);
  });

  it("TC08 decimal multiplication, half-up rounding, percent precision and extremes", () => {
    expect(calc([item(1.5, 333.33)]).oneTimeStartupCost).toBe(500); // 499.995 → 500.00
    expect(calc([item(3, 33.335)]).oneTimeStartupCost).toBe(100.01); // 100.005 → 100.01
    expect(calc([item(1, 1000)], { contingencyPercentValue: 12.555 }).contingencyAmount).toBe(
      125.55,
    );
    const huge = calc([item(1, 1e15, { id: "huge" })]);
    expect(huge.oneTimeStartupCost).toBe(0);
    expect(huge.validationIssues.some((i) => i.itemId === "huge")).toBe(true);
  });

  it("only the active contingency field is calculated and sanitized", () => {
    const percent = calc([item(1, 1000)], {
      contingencyType: "percent",
      contingencyPercentValue: 10,
      contingencyFixedValue: 900000,
      contingencyValue: 999,
    });
    expect([percent.contingencyValue, percent.contingencyAmount]).toEqual([10, 100]);
    expect(percent.validationIssues.some((i) => i.field === "contingencyFixedValue")).toBe(false);

    const fixed = calc([item(1, 1000)], {
      contingencyType: "fixed",
      contingencyPercentValue: 99,
      contingencyFixedValue: 300000,
      contingencyValue: 999,
    });
    expect([fixed.contingencyValue, fixed.contingencyAmount]).toEqual([300000, 300000]);
    expect(fixed.validationIssues.some((i) => i.field === "contingencyPercentValue")).toBe(false);

    const inactiveNegative = calc([item(1, 1000)], {
      contingencyType: "percent",
      contingencyPercentValue: 10,
      contingencyFixedValue: -1,
    });
    expect(inactiveNegative.contingencyAmount).toBe(100);
    expect(inactiveNegative.validationIssues.some((i) => i.field === "contingencyFixedValue")).toBe(
      false,
    );
  });
});
