import { useId, useState } from "react";
import { CheckCircle2, Info, Plus, Trash2, TriangleAlert } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { NumberInput } from "@/components/NumberInput";
import { StaffingComparisonTable } from "@/components/workspace/StaffingComparisonTable";
import { calculateStaffingComparison } from "@/engine/staffingComparison";
import {
  calculateStaffingPlan,
  calculateStaffingSummary,
  STAFFING_ISSUE_LABELS,
  validateReplacedFixedCostIds,
  type StaffingPlanResult,
  type StaffingPlanStatus,
  type StaffingRoleResult,
} from "@/engine/staffingCalculator";
import { useWorkspace } from "@/hooks/use-project-workspace";
import { formatNumber, formatTWD } from "@/lib/format";
import { createStaffingPlan, createStaffingRole, MAX_STAFFING_PLANS } from "@/lib/operatingPlan";
import { cn } from "@/lib/utils";
import { nonNegative, nonNegativeInteger } from "@/lib/validation";
import type {
  FixedCostItem,
  StaffingPayMode,
  StaffingPlan,
  StaffingRole,
} from "@/types/operatingPlan";

const PAY_MODE_LABELS: Record<StaffingPayMode, string> = {
  existing_fixed_costs: "沿用既有固定成本",
  custom_staffing: "自行設定薪酬",
};

const ZERO_WAGE_NOTE = "有職務的人數大於 0 但薪酬填寫為 0 元，請確認這是實際的安排。";

const STATUS: Record<StaffingPlanStatus, { label: string; className: string; icon: typeof Info }> =
  {
    valid: {
      label: "資料完整",
      className: "border-success/40 bg-success/10 text-foreground",
      icon: CheckCircle2,
    },
    incomplete: {
      label: "資料不完整",
      className: "border-warning/50 bg-warning/10 text-foreground",
      icon: TriangleAlert,
    },
    zero_wage_warning: {
      label: "含零薪酬職務",
      className: "border-warning/50 bg-warning/10 text-foreground",
      icon: TriangleAlert,
    },
  };

function ErrorText({ msg }: { msg: string | null | undefined }) {
  return msg ? (
    <p className="text-xs text-destructive" role="alert">
      {msg}
    </p>
  ) : null;
}

function RoleRow({
  role,
  result,
  wageLocked,
  onPatch,
  onDelete,
}: {
  role: StaffingRole;
  result: StaffingRoleResult | undefined;
  /** existing_fixed_costs mode: the stored wage stays visible but cannot be edited. */
  wageLocked: boolean;
  onPatch: (patch: Partial<StaffingRole>) => void;
  onDelete: () => void;
}) {
  // An out-of-range number stays in the field with an error and never reaches the saved data.
  const [headErr, setHeadErr] = useState<string | null>(null);
  const [wageErr, setWageErr] = useState<string | null>(null);
  const monthlyWage = result?.monthlyWage ?? null;

  return (
    <li className="space-y-1.5 rounded-lg border p-3" data-testid="staffing-role">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.2fr)_8rem_12rem_minmax(0,10rem)_auto] md:items-center">
        <Input
          aria-label="職務名稱"
          placeholder="職務名稱（例：護理師）"
          value={role.name}
          onChange={(e) => onPatch({ name: e.target.value })}
        />
        <NumberInput
          aria-label="人數"
          placeholder="尚未填寫"
          suffix="人"
          value={role.headcount}
          invalid={!!headErr}
          onBlur={() => setHeadErr(null)}
          onValueChange={(v) => {
            const err = nonNegativeInteger(v, "人數");
            setHeadErr(err);
            if (!err) onPatch({ headcount: v });
          }}
        />
        <NumberInput
          aria-label="每人每月預估薪酬"
          placeholder="尚未填寫"
          suffix="NT$"
          value={role.monthlyWagePerPerson}
          disabled={wageLocked}
          invalid={!wageLocked && !!wageErr}
          onBlur={() => setWageErr(null)}
          onValueChange={(v) => {
            const err = nonNegative(v, "每人每月預估薪酬");
            setWageErr(err);
            if (!err) onPatch({ monthlyWagePerPerson: v });
          }}
        />
        <p className="min-w-0 text-sm md:text-right" data-testid="staffing-role-wage">
          <span className="text-muted-foreground md:hidden">每月薪酬 </span>
          <span className="tabular-nums">
            {wageLocked ? "不計算" : monthlyWage === null ? "尚無法計算" : formatTWD(monthlyWage)}
          </span>
        </p>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`刪除職務 ${role.name.trim() || "（未命名）"}`}
          onClick={onDelete}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      {result?.hasZeroWage && (
        <p className="text-xs text-warning" data-testid="staffing-role-zero-wage">
          此職務薪酬為 0 元。
        </p>
      )}
      <ErrorText msg={headErr} />
      <ErrorText msg={wageLocked ? null : wageErr} />
    </li>
  );
}

function FixedCostChecklist({
  fixedCosts,
  selected,
  onToggle,
}: {
  fixedCosts: FixedCostItem[];
  selected: readonly string[];
  onToggle: (id: string, checked: boolean) => void;
}) {
  const uid = useId();
  if (fixedCosts.length === 0)
    return (
      <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
        尚未新增固定成本項目，目前沒有可選取的項目。
      </p>
    );
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {fixedCosts.map((f, i) => {
        const id = `${uid}-${i}`;
        return (
          <li key={`${f.id}-${i}`} className="flex min-w-0 items-center gap-2">
            <Checkbox
              id={id}
              checked={selected.includes(f.id)}
              onCheckedChange={(c) => onToggle(f.id, c === true)}
            />
            <Label htmlFor={id} className="min-w-0 truncate font-normal">
              {f.name}
              <span className="ml-1.5 text-xs text-muted-foreground">
                {f.monthlyAmount === null ? "金額未填" : formatTWD(f.monthlyAmount)}
              </span>
            </Label>
          </li>
        );
      })}
    </ul>
  );
}

function ReplacementSection({
  plan,
  result,
  fixedCosts,
  onChange,
}: {
  plan: StaffingPlan;
  result: StaffingPlanResult | undefined;
  fixedCosts: FixedCostItem[];
  /** Applied to the latest plan; returning the same list changes nothing. */
  onChange: (
    next: (ids: string[], latestFixedCosts: FixedCostItem[]) => string[] | null,
    clearReferenceError?: boolean,
  ) => void;
}) {
  // While the reference error stands, ticks live only here until the user confirms them.
  const [draft, setDraft] = useState<string[]>([]);
  const [confirmErr, setConfirmErr] = useState<string | null>(null);
  const listErrors = (result?.replacementErrors ?? []).filter(
    (e) => e.code !== "reference_error_unresolved",
  );
  const hasStale = listErrors.some((e) => e.code === "not_found" || e.code === "duplicate");

  if (plan.hasReplacementReferenceError) {
    const kept = plan.replacedFixedCostIds.map(
      (id) => fixedCosts.find((f) => f.id === id)?.name ?? "（已不存在的項目）",
    );
    return (
      <div
        className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        role="alert"
        data-testid="replacement-reference-error"
      >
        <p className="flex items-start gap-2 font-semibold text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          替代項目關聯異常（尚未解除）
        </p>
        <p className="text-muted-foreground">
          複製專案時有替代項目對應不到原本的固定成本而被排除，或替代項目資料已損毀。解除之前，此方案不能用於正式比較或採用。
        </p>
        <p data-testid="replacement-kept">
          目前仍保留的替代項目：{kept.length > 0 ? kept.join("、") : "無"}
        </p>
        <div className="space-y-2">
          <p className="font-medium">請重新選擇此方案要取代的固定成本：</p>
          <FixedCostChecklist
            fixedCosts={fixedCosts}
            selected={draft}
            onToggle={(id, checked) => {
              setConfirmErr(null);
              setDraft((d) =>
                checked ? [...d.filter((x) => x !== id), id] : d.filter((x) => x !== id),
              );
            }}
          />
        </div>
        <ErrorText msg={confirmErr} />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={draft.length === 0}
            onClick={() => {
              const errs = validateReplacedFixedCostIds(draft, fixedCosts);
              if (errs.length > 0) {
                setConfirmErr(errs[0]?.message ?? "所選項目無法通過檢查。");
                return;
              }
              onChange(
                (_ids, latest) =>
                  validateReplacedFixedCostIds(draft, latest).length === 0 ? draft : null,
                true,
              );
            }}
          >
            確認替代項目
          </Button>
          <Button size="sm" variant="outline" onClick={() => onChange(() => [], true)}>
            確認不取代任何固定成本
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <FixedCostChecklist
        fixedCosts={fixedCosts}
        selected={plan.replacedFixedCostIds}
        onToggle={(id, checked) =>
          onChange((ids, latest) =>
            checked
              ? latest.some((f) => f.id === id)
                ? [...ids.filter((x) => x !== id), id]
                : null
              : ids.filter((x) => x !== id),
          )
        }
      />
      {listErrors.length > 0 && (
        <div
          className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
          role="alert"
          data-testid="replacement-errors"
        >
          <ul className="list-disc space-y-0.5 pl-5 text-destructive">
            {listErrors.map((e, i) => (
              <li key={i}>{e.message}</li>
            ))}
          </ul>
          {hasStale && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                onChange((ids, latest) => [
                  ...new Set(ids.filter((id) => latest.some((f) => f.id === id))),
                ])
              }
            >
              移除失效與重複的選取
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function StaffingPlansPanel() {
  const { bundle, budget, staffing, staffingComparison, staffingAdoption, update } = useWorkspace();
  const { staffingPlans, fixedCosts, adoptedStaffingPlanId, staffingPayMode } =
    bundle.operatingPlan;
  const custom = staffingPayMode === "custom_staffing";
  const [deleting, setDeleting] = useState<{ id: string; index: number; name: string } | null>(
    null,
  );
  const atLimit = staffingPlans.length >= MAX_STAFFING_PLANS;

  // Every change goes through the workspace update(), against the latest bundle. A plan is
  // addressed by position and id together so a stale screen can never edit another plan.
  const setPlans = (fn: (plans: StaffingPlan[], fixed: FixedCostItem[]) => StaffingPlan[]) =>
    update((b) => {
      const next = fn(b.operatingPlan.staffingPlans, b.operatingPlan.fixedCosts);
      return next === b.operatingPlan.staffingPlans
        ? b
        : { ...b, operatingPlan: { ...b.operatingPlan, staffingPlans: next } };
    });
  const patchPlan = (
    index: number,
    id: string,
    fn: (p: StaffingPlan, fixed: FixedCostItem[]) => StaffingPlan,
  ) =>
    setPlans((plans, fixed) =>
      plans.map((p, i) => (i === index && p.id === id ? fn(p, fixed) : p)),
    );

  // Switching the mode writes the mode field only: wages, replacement picks, the reference-error
  // flag, the adopted id and every other id are carried over untouched.
  const setPayMode = (mode: StaffingPayMode) =>
    update((b) =>
      b.operatingPlan.staffingPayMode === mode
        ? b
        : { ...b, operatingPlan: { ...b.operatingPlan, staffingPayMode: mode } },
    );

  // Adoption only ever writes adoptedStaffingPlanId, through the same update() and save flow.
  // Checked again on the latest bundle: custom mode only, and only a plan that is still usable
  // and whose finance is still computable by the same comparison used on screen.
  const adoptPlan = (index: number, id: string) =>
    update((b) => {
      const op = b.operatingPlan;
      const plan = op.staffingPlans[index];
      if (op.staffingPayMode !== "custom_staffing" || !plan || plan.id !== id) return b;
      if (op.adoptedStaffingPlanId === id) return b;
      if (op.staffingPlans.filter((p) => p.id === id).length !== 1) return b;
      if (!calculateStaffingPlan(plan, op.fixedCosts, op.staffingPayMode).isUsable) return b;
      const latestStaffing = calculateStaffingSummary({
        staffingPlans: op.staffingPlans,
        fixedCosts: op.fixedCosts,
        mode: op.staffingPayMode,
      });
      const latestComparison = calculateStaffingComparison({
        operatingPlan: op,
        staffing: latestStaffing,
        workingCapital: {
          monthlyWorkingCapital: b.settings.monthlyWorkingCapital,
          reserveMonths: b.settings.reserveMonths,
          workingCapitalTotal: budget.workingCapitalTotal,
        },
      });
      const compared = latestComparison.plans[index];
      if (compared?.planId !== id || compared.finance.status !== "ok") return b;
      return { ...b, operatingPlan: { ...op, adoptedStaffingPlanId: id } };
    });
  const cancelAdoption = () =>
    update((b) =>
      b.operatingPlan.adoptedStaffingPlanId === null
        ? b
        : { ...b, operatingPlan: { ...b.operatingPlan, adoptedStaffingPlanId: null } },
    );
  // An adopted id with no plan card to show it on still needs its notice and its way out.
  const adoptionOrphaned =
    adoptedStaffingPlanId !== null && !staffingPlans.some((p) => p.id === adoptedStaffingPlanId);

  const addPlan = () =>
    setPlans((plans) => {
      if (plans.length >= MAX_STAFFING_PLANS) return plans;
      const names = ["方案 A", "方案 B", "方案 C"];
      const name = names.find((n) => !plans.some((p) => p.name === n)) ?? "新方案";
      return [...plans, createStaffingPlan(name)];
    });

  const removePlan = (index: number, id: string) =>
    update((b) => {
      const op = b.operatingPlan;
      // An adopted plan is never removed from under its adoption.
      if (op.adoptedStaffingPlanId === id) return b;
      if (op.staffingPlans[index]?.id !== id) return b;
      return {
        ...b,
        operatingPlan: { ...op, staffingPlans: op.staffingPlans.filter((_, i) => i !== index) },
      };
    });

  return (
    <Card className="p-6" data-testid="staffing-panel">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:flex sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="mb-1 font-semibold">人力配置方案</h2>
          <p className="text-sm text-muted-foreground">
            最多可建立 {MAX_STAFFING_PLANS}{" "}
            組方案，各自填寫職務與人數；選擇「自行設定薪酬」時再填寫每人每月預估薪酬。變更會自動儲存。
          </p>
        </div>
        <Button className="shrink-0" onClick={addPlan} disabled={atLimit}>
          <Plus className="mr-1 h-4 w-4" />
          新增方案
        </Button>
      </div>
      <div
        className="mt-4 space-y-2 rounded-lg border p-4"
        data-testid="staffing-pay-mode"
        data-mode={staffingPayMode}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:flex sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">薪酬設定方式（所有方案共用）</h3>
            <p className="text-sm text-primary" data-testid="staffing-pay-mode-active">
              目前啟用：{PAY_MODE_LABELS[staffingPayMode]}
            </p>
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="薪酬設定方式"
            value={staffingPayMode}
            onValueChange={(v) => v && setPayMode(v as StaffingPayMode)}
          >
            <ToggleGroupItem value="existing_fixed_costs">
              {PAY_MODE_LABELS.existing_fixed_costs}
            </ToggleGroupItem>
            <ToggleGroupItem value="custom_staffing">
              {PAY_MODE_LABELS.custom_staffing}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <p className="text-sm text-muted-foreground" data-testid="staffing-pay-mode-note">
          {custom
            ? "各方案需填寫每人每月預估薪酬，並至少選一筆要取代的既有固定成本。"
            : "人事費用沿用固定營運成本中的金額，各方案只比較職務與人數。薪酬欄位已鎖定，先前填寫的薪酬與替代項目都會保留，切回「自行設定薪酬」即可繼續編輯。"}
        </p>
      </div>
      {adoptionOrphaned && (
        <div
          className="mt-3 space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
          role="alert"
          data-testid="staffing-adoption-orphan"
        >
          <p className="font-semibold text-destructive">
            {custom ? "採用方案資料不完整" : "目前採用已暫停"}
          </p>
          <p className="text-muted-foreground">
            {custom
              ? "找不到先前採用的方案，方案可能已被移除或資料已損毀。總覽暫不顯示營運分析數字；取消採用後會改以原始營運資料計算。"
              : "先前採用的方案已找不到，目前也未套用。可以在這裡取消採用。"}
          </p>
          <Button size="sm" variant="outline" onClick={cancelAdoption}>
            取消採用
          </Button>
        </div>
      )}
      {atLimit && (
        <p className="mt-2 text-sm text-muted-foreground" data-testid="staffing-limit-note">
          已達 {MAX_STAFFING_PLANS} 組方案上限；刪除其中一組後才能再新增。
        </p>
      )}
      <p className="mt-3 flex items-start gap-1.5 text-sm text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        此處只彙整您輸入的人數與薪酬合計，不代表建議的人力配置。公司負擔的勞健保、勞退及其他人事成本不會自動計算，請保留在固定營運成本。留白代表「尚未填寫」，不會被視為
        0。
      </p>

      {staffingPlans.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          尚未建立人力配置方案
        </p>
      ) : (
        <ul className="mt-4 space-y-4">
          {staffingPlans.map((plan, index) => {
            const result = staffing.plans[index];
            const status = result?.status ?? "incomplete";
            const st = STATUS[status];
            const adopted = adoptedStaffingPlanId === plan.id;
            const planLabel = plan.name.trim() || "（未命名方案）";
            const finance = staffingComparison.plans[index]?.finance;
            const adoptable = custom && finance?.status === "ok";
            const blockedReasons = finance?.status === "unavailable" ? finance.reasons : [];
            const adoptionBroken = adopted && staffingAdoption.status === "error";
            return (
              <li
                key={`${plan.id}-${index}`}
                className="space-y-4 rounded-lg border p-4"
                data-testid="staffing-plan"
                data-status={status}
              >
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={`staffing-name-${index}`}>方案名稱</Label>
                    <Input
                      id={`staffing-name-${index}`}
                      placeholder="方案名稱"
                      value={plan.name}
                      aria-invalid={plan.name.trim() === "" || undefined}
                      className={plan.name.trim() === "" ? "border-destructive" : undefined}
                      onChange={(e) =>
                        patchPlan(index, plan.id, (p) => ({ ...p, name: e.target.value }))
                      }
                    />
                    {plan.name.trim() === "" && <ErrorText msg="方案名稱為必填，不可空白。" />}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="mt-6"
                    aria-label={`刪除方案 ${planLabel}`}
                    disabled={adopted}
                    onClick={() => setDeleting({ id: plan.id, index, name: planLabel })}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {adopted && (
                  <p className="text-xs text-muted-foreground">
                    此方案目前為採用中的方案，不能刪除。
                  </p>
                )}

                <div
                  className={cn("flex items-start gap-3 rounded-lg border p-3", st.className)}
                  data-testid="staffing-status"
                  data-status={status}
                  role="status"
                >
                  <st.icon className="mt-0.5 h-5 w-5 shrink-0" />
                  <div className="min-w-0 space-y-1 text-sm">
                    <p className="font-semibold">方案狀態：{st.label}</p>
                    {status === "valid" && (
                      <p className="text-muted-foreground">必要欄位皆已填寫。</p>
                    )}
                    {status === "incomplete" && (
                      <p className="text-muted-foreground">
                        待補：
                        {(result?.issues ?? []).map((i) => STAFFING_ISSUE_LABELS[i]).join("、")}。
                        {custom && "補齊前方案仍不可正式套用。"}
                      </p>
                    )}
                    {result?.hasZeroWageWarning && (
                      <p data-testid="staffing-zero-wage-note">零薪酬提醒：{ZERO_WAGE_NOTE}</p>
                    )}
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold">職務</h3>
                  {plan.roles.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                      尚未新增職務
                    </p>
                  ) : (
                    <>
                      <div className="hidden gap-3 px-3 text-xs text-muted-foreground md:grid md:grid-cols-[minmax(0,1.2fr)_8rem_12rem_minmax(0,10rem)_auto]">
                        <span>職務名稱</span>
                        <span>人數</span>
                        <span>每人每月預估薪酬</span>
                        <span className="text-right">每月薪酬</span>
                        <span className="w-9" />
                      </div>
                      <ul className="space-y-3">
                        {plan.roles.map((role, roleIndex) => (
                          <RoleRow
                            key={`${role.id}-${roleIndex}`}
                            role={role}
                            result={result?.roles[roleIndex]}
                            wageLocked={!custom}
                            onPatch={(patch) =>
                              patchPlan(index, plan.id, (p) => ({
                                ...p,
                                roles: p.roles.map((r, i) =>
                                  i === roleIndex && r.id === role.id ? { ...r, ...patch } : r,
                                ),
                              }))
                            }
                            onDelete={() =>
                              patchPlan(index, plan.id, (p) => ({
                                ...p,
                                roles: p.roles.filter(
                                  (r, i) => !(i === roleIndex && r.id === role.id),
                                ),
                              }))
                            }
                          />
                        ))}
                      </ul>
                    </>
                  )}
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:flex sm:items-center sm:justify-between">
                    <Button
                      variant="outline"
                      size="sm"
                      className="justify-self-start"
                      onClick={() =>
                        patchPlan(index, plan.id, (p) => ({
                          ...p,
                          roles: [...p.roles, createStaffingRole()],
                        }))
                      }
                    >
                      <Plus className="mr-1 h-4 w-4" />
                      新增職務
                    </Button>
                    <p className="min-w-0 text-sm" data-testid="staffing-total">
                      <span className="text-muted-foreground">方案每月薪酬總額 </span>
                      <span className="font-semibold tabular-nums">
                        {!custom
                          ? "不計算（沿用既有固定成本）"
                          : result && result.totalMonthlyWage !== null
                            ? formatTWD(result.totalMonthlyWage)
                            : "尚無法計算"}
                      </span>
                      {result && result.totalHeadcount !== null && (
                        <span className="ml-2 text-muted-foreground">
                          合計 {formatNumber(result.totalHeadcount)} 人
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                {(custom || adopted) && (
                  <div
                    className="space-y-2 rounded-lg border p-3 text-sm"
                    data-testid="staffing-adoption"
                    data-adoption={
                      !adopted ? "none" : !custom ? "paused" : adoptionBroken ? "error" : "applied"
                    }
                  >
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                      <p className="min-w-0 font-semibold">
                        {!adopted
                          ? "尚未採用"
                          : !custom
                            ? "目前採用已暫停"
                            : adoptionBroken
                              ? "目前採用（資料不完整，尚未套用）"
                              : "目前採用"}
                      </p>
                      {adopted ? (
                        <Button size="sm" variant="outline" onClick={cancelAdoption}>
                          取消採用
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          disabled={!adoptable}
                          onClick={() => adoptPlan(index, plan.id)}
                        >
                          採用此方案
                        </Button>
                      )}
                    </div>
                    {adopted && !custom && (
                      <p className="text-muted-foreground">
                        「沿用既有固定成本」不套用人力方案，營運分析以原始營運資料計算。切回「自行設定薪酬」後會重新檢查此方案並恢復套用。
                      </p>
                    )}
                    {adopted && custom && !adoptionBroken && (
                      <p className="text-muted-foreground">
                        總覽的營運分析以此方案的薪酬取代所選固定成本後計算；原固定成本資料不會被修改。
                      </p>
                    )}
                    {adoptionBroken && staffingAdoption.status === "error" && (
                      <div className="text-destructive" role="alert">
                        <p>採用方案資料不完整，總覽暫不顯示營運分析數字：</p>
                        <ul className="list-disc pl-5">
                          {staffingAdoption.reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!adopted && !adoptable && (
                      <div className="text-muted-foreground" data-testid="staffing-adopt-blocked">
                        <p>此方案目前不能採用：</p>
                        <ul className="list-disc pl-5">
                          {(blockedReasons.length > 0 ? blockedReasons : ["方案資料不完整"]).map(
                            (r, i) => (
                              <li key={i}>{r}</li>
                            ),
                          )}
                        </ul>
                      </div>
                    )}
                    {!adopted && adoptable && adoptedStaffingPlanId !== null && (
                      <p className="text-muted-foreground">
                        採用後會取代目前採用的方案；同一時間只會採用一組。
                      </p>
                    )}
                  </div>
                )}

                {custom && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold">此方案取代的既有固定成本</h3>
                    <p className="text-sm text-muted-foreground">
                      勾選此方案薪酬要取代的固定成本項目（例如原本的人事費），至少選一筆；所有固定成本項目都可以選取，原固定成本資料不會被修改。
                    </p>
                    <ReplacementSection
                      plan={plan}
                      result={result}
                      fixedCosts={fixedCosts}
                      onChange={(next, clearReferenceError) =>
                        patchPlan(index, plan.id, (p, fixed) => {
                          const ids = next(p.replacedFixedCostIds, fixed);
                          if (ids === null) return p;
                          return {
                            ...p,
                            replacedFixedCostIds: ids,
                            hasReplacementReferenceError: clearReferenceError
                              ? false
                              : p.hasReplacementReferenceError,
                          };
                        })
                      }
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <StaffingComparisonTable />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>刪除「{deleting?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              此方案的職務、人數、薪酬與替代項目設定將一併移除，無法復原。固定營運成本不受影響。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleting) removePlan(deleting.index, deleting.id);
                setDeleting(null);
              }}
            >
              刪除方案
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
