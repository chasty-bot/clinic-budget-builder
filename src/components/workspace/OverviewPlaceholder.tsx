import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  CheckCircle2,
  CircleAlert,
  Info,
  LayoutDashboard,
  TriangleAlert,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  BREAK_EVEN_VISITS_NOTE,
  SCENARIO_NOTE,
  type Computed,
  type UnavailableReason,
} from "@/engine/operatingCalculator";
import { useWorkspace } from "@/hooks/use-project-workspace";
import { formatNumber, formatPercent, formatTWD } from "@/lib/format";
import { EXPENSE_MODULES } from "@/lib/systemCategories";
import { cn } from "@/lib/utils";

const CHART_CONFIG: ChartConfig = { amount: { label: "金額" } };
const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

function Indicator({
  code,
  name,
  value,
  note,
  emphasis = false,
}: {
  code: string;
  name: string;
  value: number;
  note: string;
  emphasis?: boolean;
}) {
  return (
    <Card
      className={cn("p-4", emphasis && "border-primary bg-accent")}
      data-testid={`indicator-${code}`}
    >
      <div className="flex items-center gap-2">
        <span className="shrink-0 rounded bg-primary px-1.5 py-0.5 text-xs font-semibold text-primary-foreground">
          {code}
        </span>
        <p className="min-w-0 text-sm font-medium">{name}</p>
      </div>
      <p className="mt-2 text-xl font-semibold tabular-nums">{formatTWD(value)}</p>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    </Card>
  );
}

function Row({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-2 text-sm",
        strong && "border-t font-semibold",
      )}
    >
      <span className="min-w-0 truncate">{label}</span>
      <span className="tabular-nums">{formatTWD(value)}</span>
    </div>
  );
}

type ValueKind = "currency" | "number" | "percent";

const UNAVAILABLE_MESSAGES: Record<UnavailableReason, string> = {
  revenue_incomplete: "營收資料尚未填寫完整",
  fixed_cost_incomplete: "固定成本資料不完整",
  variable_cost_incomplete: "變動成本尚未估算",
  visits_missing: "請先填寫大於 0 的預估看診人次",
  zero_revenue: "每月總營收為 0，無法計算",
  variable_cost_rate_too_high: "變動成本率達 100% 以上，無法計算",
  non_positive_contribution: "平均每人次貢獻未大於 0，無法計算",
  result_out_of_range: "數值超出可計算範圍",
};

const RUNWAY_NOTE =
  "虧損支撐月數為簡化估算，未納入實際現金流、應收帳款、額外支出及其他資金變動，不代表實際可營運期間。";

function isFiniteNumber(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function formatValue(value: number, kind: ValueKind): string {
  if (kind === "percent") return formatPercent(value);
  return kind === "number" ? formatNumber(value) : formatTWD(value);
}

function ComputedText({
  value,
  kind = "currency",
  balance = false,
  testId,
}: {
  value: Computed;
  kind?: ValueKind;
  balance?: boolean;
  testId?: string | undefined;
}) {
  const balanceStatus =
    balance && value.status === "ok"
      ? value.value > 0
        ? "positive"
        : value.value < 0
          ? "negative"
          : "zero"
      : undefined;
  return (
    <span
      className={cn(
        "tabular-nums",
        balanceStatus === "positive" && "text-success",
        balanceStatus === "negative" && "text-destructive",
      )}
      data-testid={testId}
      data-status={value.status}
      data-balance={balanceStatus}
    >
      {value.status === "ok" ? formatValue(value.value, kind) : UNAVAILABLE_MESSAGES[value.reason]}
    </span>
  );
}

function ComputedRow({
  label,
  value,
  kind = "currency",
  balance = false,
  strong = false,
  testId,
}: {
  label: string;
  value: Computed;
  kind?: ValueKind;
  balance?: boolean;
  strong?: boolean;
  testId?: string | undefined;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-2 text-sm",
        strong && "border-t font-semibold",
      )}
    >
      <span className="min-w-0">{label}</span>
      <ComputedText value={value} kind={kind} balance={balance} testId={testId} />
    </div>
  );
}

function RawRow({
  label,
  value,
  kind = "currency",
  testId,
}: {
  label: string;
  value: number | null;
  kind?: ValueKind;
  testId?: string | undefined;
}) {
  const filled = isFiniteNumber(value);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-2 text-sm">
      <span className="min-w-0">{label}</span>
      <span className="tabular-nums" data-testid={testId} data-status={filled ? "ok" : "missing"}>
        {filled ? formatValue(value, kind) : "尚未填寫"}
      </span>
    </div>
  );
}

function TextRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-2 text-sm",
        strong && "border-t font-semibold",
      )}
    >
      <span className="min-w-0">{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </div>
  );
}

/**
 * Shown instead of the whole operating analysis while the adopted staffing plan cannot be
 * applied. It reads nothing but the adoption state, so no operating number, original or
 * adopted, can reach the screen from here.
 */
function AdoptionErrorNotice({ projectId, reasons }: { projectId: string; reasons: string[] }) {
  return (
    <section
      aria-label="營運財務分析"
      className="space-y-4 border-t pt-6"
      data-testid="operating-analysis"
      data-adoption="error"
    >
      <h2 className="text-lg font-semibold">營運財務分析</h2>
      <Card
        className="space-y-3 border-destructive/40 bg-destructive/5 p-6"
        role="alert"
        data-testid="adoption-error"
      >
        <h3 className="flex items-start gap-2 font-semibold text-destructive">
          <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0" />
          採用方案資料不完整
        </h3>
        <p className="text-sm text-muted-foreground">
          目前採用的人力方案無法套用，因此暫不顯示任何營運分析數字。請修正方案資料，或取消採用後改以原始營運資料計算。開辦預算指標不受影響。
        </p>
        <ul className="list-disc space-y-0.5 pl-5 text-sm" data-testid="adoption-error-reasons">
          {reasons.map((reason, i) => (
            <li key={i}>{reason}</li>
          ))}
        </ul>
        <Button asChild variant="outline" size="sm">
          <Link to="/projects/$projectId" params={{ projectId }} search={{ tab: "operating" }}>
            前往人力方案設定
          </Link>
        </Button>
      </Card>
    </section>
  );
}

/** Gate at the outermost level: a broken adoption never mounts the analysis below. */
function OperatingAnalysis() {
  const { staffingAdoption, bundle } = useWorkspace();
  if (staffingAdoption.status === "error")
    return <AdoptionErrorNotice projectId={bundle.project.id} reasons={staffingAdoption.reasons} />;
  return <OperatingAnalysisContent />;
}

/** Operating presentation only: every calculated value is read from workspace.operating. */
function OperatingAnalysisContent() {
  const { operating, bundle, budget, staffingAdoption } = useWorkspace();
  const plan = bundle.operatingPlan;
  const { revenue, fixedCosts, variableCosts } = plan;
  const isEmpty =
    revenue.baselineVisitCount === null &&
    revenue.monthlyNhiRevenue === null &&
    revenue.monthlySelfPayRevenue === null &&
    fixedCosts.length === 0 &&
    variableCosts.monthlyVariableCost === null &&
    variableCosts.variableCostPerVisit === null;
  const missingFixedAmounts = fixedCosts.filter((item) => item.monthlyAmount === null).length;
  const baselineVisits = revenue.baselineVisitCount;
  const breakEvenVisits = operating.breakEvenVisitCount;
  const visitGap =
    breakEvenVisits.status === "ok" && isFiniteNumber(baselineVisits)
      ? baselineVisits - breakEvenVisits.value
      : null;
  const runway = operating.conservativeRunway;
  const hasWorkingCapitalInputs =
    isFiniteNumber(bundle.settings.monthlyWorkingCapital) &&
    isFiniteNumber(bundle.settings.reserveMonths);
  const availableWorkingCapital =
    runway.status === "ok"
      ? formatTWD(runway.workingCapitalTotal)
      : hasWorkingCapitalInputs
        ? formatTWD(budget.workingCapitalTotal)
        : "尚未設定週轉金";
  const runwayLoss =
    runway.status === "ok"
      ? formatTWD(runway.monthlyLoss)
      : runway.status === "no_loss"
        ? "目前情境未產生虧損"
        : runway.status === "working_capital_not_set"
          ? "尚未設定週轉金"
          : UNAVAILABLE_MESSAGES[runway.reason];
  const runwayMonths =
    runway.status === "ok"
      ? `${formatNumber(runway.months)} 個月`
      : runway.status === "no_loss"
        ? "目前情境未產生虧損"
        : runway.status === "working_capital_not_set"
          ? "尚未設定週轉金"
          : UNAVAILABLE_MESSAGES[runway.reason];

  return (
    <section
      aria-label="營運財務分析"
      className="space-y-4 border-t pt-6"
      data-testid="operating-analysis"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">營運財務分析</h2>
          <p className="text-sm text-muted-foreground">依每月營運資料推估，不影響開辦預算指標。</p>
          {staffingAdoption.status === "applied" && (
            <p className="text-sm text-primary" data-testid="adoption-applied">
              已套用人力方案「{staffingAdoption.planName}
              」：固定成本以該方案的薪酬取代所選的既有固定成本後計算。
            </p>
          )}
        </div>
        <Button asChild variant="outline" size="sm">
          <Link
            to="/projects/$projectId"
            params={{ projectId: bundle.project.id }}
            search={{ tab: "operating" }}
          >
            前往營運資料
          </Link>
        </Button>
      </div>

      {isEmpty ? (
        <Card
          className="flex flex-col items-center gap-2 border-dashed p-8 text-center"
          data-testid="operating-empty"
        >
          <h3 className="font-semibold">尚未設定營運資料</h3>
          <p className="max-w-md text-sm text-muted-foreground">
            請前往「營運資料」填寫收入、固定成本與變動成本；留白不會被視為 0 元。
          </p>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card className="p-6" data-testid="monthly-operating">
              <h3 className="font-semibold">每月營運概況</h3>
              <div className="mt-3">
                <RawRow
                  label="每月健保收入"
                  value={revenue.monthlyNhiRevenue}
                  testId="operating-nhi-revenue"
                />
                <RawRow
                  label="每月自費收入"
                  value={revenue.monthlySelfPayRevenue}
                  testId="operating-self-pay-revenue"
                />
                <ComputedRow
                  label="每月總營收"
                  value={operating.monthlyRevenue}
                  strong
                  testId="monthly-revenue"
                />
                <ComputedRow
                  label="固定成本"
                  value={operating.fixedCostTotal}
                  testId="monthly-fixed-cost"
                />
                <ComputedRow
                  label="變動成本"
                  value={operating.monthlyVariableCost}
                  testId="monthly-variable-cost"
                />
                <ComputedRow
                  label="營運結餘"
                  value={operating.operatingBalance}
                  balance
                  strong
                  testId="operating-balance"
                />
                <ComputedRow
                  label="營運結餘率"
                  value={operating.operatingMarginPercent}
                  kind="percent"
                  testId="operating-margin"
                />
              </div>
              <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                {fixedCosts.length === 0 && <p data-testid="fixed-cost-empty">尚未設定固定成本</p>}
                {missingFixedAmounts > 0 && (
                  <p data-testid="fixed-cost-missing">
                    有 {formatNumber(missingFixedAmounts)} 筆固定成本尚未填寫金額。
                  </p>
                )}
              </div>
            </Card>

            <Card className="p-6" data-testid="break-even-analysis">
              <h3 className="font-semibold">損益兩平分析</h3>
              <div className="mt-3">
                <ComputedRow
                  label="損益兩平營收"
                  value={operating.breakEvenRevenue}
                  testId="break-even-revenue"
                />
                <ComputedRow
                  label="損益兩平看診人次"
                  value={operating.breakEvenVisitCount}
                  kind="number"
                  testId="break-even-visits"
                />
                <RawRow
                  label="每月預估看診人次"
                  value={baselineVisits}
                  kind="number"
                  testId="baseline-visits"
                />
              </div>
              <div
                className="mt-3 rounded-lg bg-secondary p-4"
                data-testid="visit-gap"
                data-status={
                  visitGap === null ? "unavailable" : visitGap >= 0 ? "achieved" : "not_reached"
                }
              >
                <p className="text-sm font-medium">預估人次－損益兩平人次</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {visitGap === null ? "資料不足" : `${formatNumber(visitGap)} 人次`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {visitGap === null
                    ? "待收入、成本及看診人次資料完整後計算。"
                    : visitGap >= 0
                      ? "已達損益兩平人次。"
                      : "尚未達損益兩平人次。"}
                </p>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">{BREAK_EVEN_VISITS_NOTE}</p>
            </Card>
          </div>

          <Card className="p-6" data-testid="scenario-analysis">
            <h3 className="font-semibold">三情境分析</h3>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th scope="col" className="py-2 pr-4 font-medium">
                      情境
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      看診人次
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      營收
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      固定成本
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      變動成本
                    </th>
                    <th scope="col" className="py-2 pl-4 text-right font-medium">
                      營運結餘
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {operating.scenarios.map((scenario) => (
                    <tr
                      key={scenario.key}
                      className="border-b last:border-0"
                      data-testid={`scenario-${scenario.key}`}
                    >
                      <th scope="row" className="py-3 pr-4 text-left font-medium">
                        {scenario.key === "conservative"
                          ? "保守"
                          : scenario.key === "base"
                            ? "一般"
                            : "樂觀"}
                      </th>
                      <td className="px-4 py-3 text-right">
                        <ComputedText
                          value={scenario.visitCount}
                          kind="number"
                          testId={`scenario-${scenario.key}-visits`}
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ComputedText
                          value={scenario.revenue}
                          testId={`scenario-${scenario.key}-revenue`}
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ComputedText
                          value={scenario.fixedCost}
                          testId={`scenario-${scenario.key}-fixed`}
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ComputedText
                          value={scenario.variableCost}
                          testId={`scenario-${scenario.key}-variable`}
                        />
                      </td>
                      <td className="py-3 pl-4 text-right">
                        <ComputedText
                          value={scenario.balance}
                          balance
                          testId={`scenario-${scenario.key}-balance`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">{SCENARIO_NOTE}</p>
          </Card>

          <Card className="p-6" data-testid="conservative-runway" data-status={runway.status}>
            <h3 className="font-semibold">週轉金支撐能力</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {runway.status === "ok"
                ? "依保守情境的每月虧損估算。"
                : runway.status === "no_loss"
                  ? "目前情境未產生虧損。"
                  : runway.status === "working_capital_not_set"
                    ? "尚未設定週轉金。"
                    : "保守情境資料不足，暫無法估算。"}
            </p>
            <div className="mt-3">
              <TextRow label="可用營運週轉金" value={availableWorkingCapital} />
              <TextRow label="保守情境每月虧損" value={runwayLoss} />
              <TextRow label="虧損支撐月數" value={runwayMonths} strong />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">{RUNWAY_NOTE}</p>
          </Card>
        </>
      )}
    </section>
  );
}

/**
 * Startup-budget overview. Display only: every amount comes from the workspace
 * (`calculateProjectBudget()` result and the hook's `preOpeningSubtotal`).
 */
export function OverviewDashboard() {
  const { budget, preOpeningSubtotal } = useWorkspace();
  const funding = budget.fundingSources;

  const isEmpty =
    budget.totalItemCount === 0 &&
    budget.recommendedTotalFunding === 0 &&
    funding.totalPlannedFunding === 0;

  const contingencyNote =
    budget.contingencyType === "fixed"
      ? "固定金額"
      : `${formatPercent(budget.contingencyValue)} × ${
          budget.contingencyBase === "indicator_a_one_time" ? "A" : "S"
        }（${formatTWD(budget.contingencyBaseAmount)}）`;

  const gap =
    budget.fundingGapStatus === "shortfall"
      ? {
          label: "資金缺口",
          value: budget.fundingGap,
          note: "資金來源合計低於 C，尚需補足的金額。",
          tone: "text-destructive",
          Icon: CircleAlert,
        }
      : budget.fundingGapStatus === "surplus"
        ? {
            label: "資金超額",
            value: budget.fundingSurplus,
            note: "資金來源合計高於 C，超出的金額。",
            tone: "text-success",
            Icon: CheckCircle2,
          }
        : {
            label: "資金平衡",
            value: 0,
            note: "資金來源合計與 C 相等。",
            tone: "text-foreground",
            Icon: CheckCircle2,
          };

  const moduleRows = [
    ...budget.byModule
      .filter((m) => m.subtotal > 0)
      .map((m) => {
        const meta = EXPENSE_MODULES.find((x) => x.group === m.moduleGroup);
        return {
          key: m.moduleGroup,
          label: meta ? `${meta.short} ${meta.label}` : m.moduleGroup,
          amount: m.subtotal,
        };
      }),
    ...(budget.otherUnclassifiedFunds > 0
      ? [{ key: "unclassified", label: "未分類開業前資金", amount: budget.otherUnclassifiedFunds }]
      : []),
  ];

  const categoryRows = budget.byCategory
    .filter((c) => c.subtotal > 0)
    .sort((a, b) => b.subtotal - a.subtotal);

  return (
    <div className="space-y-4" data-testid="overview-dashboard">
      {isEmpty && (
        <Card
          className="flex flex-col items-center gap-3 border-dashed p-10 text-center"
          data-testid="overview-empty"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-primary">
            <LayoutDashboard className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold">尚未編列任何預算</h2>
          <p className="max-w-md text-sm text-muted-foreground">
            請先到「場地與裝潢」等模組新增費用項目，並在「週轉金與預備金」填寫週轉金與資金來源，總覽會自動更新。
          </p>
        </Card>
      )}

      <section aria-label="資金需求指標" className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <Indicator
          code="A"
          name="一次性開辦支出"
          value={budget.oneTimeStartupCost}
          note="不含押金、預付、備貨與週轉金"
        />
        <Indicator
          code="S"
          name="開業前資金需求"
          value={preOpeningSubtotal}
          note="A + 押金 + 預付 + 初期備貨 + 其他及未分類開業前資金"
        />
        <Indicator
          code="預備金"
          name="預備金"
          value={budget.contingencyAmount}
          note={contingencyNote}
        />
        <Indicator
          code="B"
          name="含預備金的開業前資金需求"
          value={budget.preOpeningCapitalRequired}
          note="S + 預備金"
        />
        <Indicator
          code="C"
          name="總資金需求"
          value={budget.recommendedTotalFunding}
          note="B + 營運週轉金"
          emphasis
        />
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="p-6">
          <h2 className="font-semibold">資金需求組成</h2>
          <div className="mt-3">
            <Row label="A 一次性開辦支出" value={budget.oneTimeStartupCost} />
            <Row label="押金" value={budget.depositTotal} />
            <Row label="預付費用" value={budget.prepaidTotal} />
            <Row label="初期備貨" value={budget.initialInventoryTotal} />
            <Row label="其他開業前資金" value={budget.otherPreOpeningTotal} />
            <Row label="未分類開業前資金" value={budget.otherUnclassifiedFunds} />
            <Row label="S 開業前資金需求" value={preOpeningSubtotal} strong />
            <Row label="預備金" value={budget.contingencyAmount} />
            <Row
              label="B 含預備金的開業前資金需求"
              value={budget.preOpeningCapitalRequired}
              strong
            />
            <Row
              label={`營運週轉金（${formatTWD(budget.monthlyWorkingCapital)} × ${formatNumber(budget.reserveMonths)} 個月）`}
              value={budget.workingCapitalTotal}
            />
            <Row label="C 總資金需求" value={budget.recommendedTotalFunding} strong />
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="font-semibold">資金來源比較</h2>
          <p className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            資金來源不會抵減 A／S／B／C，僅與 C 比較。
          </p>
          <div className="mt-3">
            <Row label="自有資金" value={funding.equityOwnerTotal} />
            <Row label="銀行借款" value={funding.bankLoanTotal} />
            <Row label="其他投資" value={funding.otherInvestmentTotal} />
            <Row label="資金來源合計" value={funding.totalPlannedFunding} strong />
            <Row label="C 總資金需求" value={budget.recommendedTotalFunding} />
          </div>
          <div className="mt-2 flex justify-center text-muted-foreground">
            <ArrowDown className="h-4 w-4" />
          </div>
          <div
            className="mt-2 rounded-lg bg-secondary p-4"
            data-testid="funding-gap"
            data-status={budget.fundingGapStatus}
          >
            <p className={cn("flex items-center gap-1.5 text-sm font-medium", gap.tone)}>
              <gap.Icon className="h-4 w-4 shrink-0" />
              {gap.label}
            </p>
            <p className={cn("mt-1 text-2xl font-semibold tabular-nums", gap.tone)}>
              {formatTWD(gap.value)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{gap.note}</p>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="p-6">
          <h2 className="font-semibold">開辦成本分類</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            各模組已編列金額（不含預備金與週轉金）
          </p>
          {moduleRows.length === 0 ? (
            <p
              className="mt-4 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground"
              data-testid="chart-empty"
            >
              尚無可顯示的金額，新增費用項目後會出現圖表。
            </p>
          ) : (
            <ChartContainer
              config={CHART_CONFIG}
              className="mt-4 aspect-auto w-full"
              style={{ height: moduleRows.length * 48 + 40 }}
              data-testid="module-chart"
            >
              <BarChart data={moduleRows} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid horizontal={false} />
                <XAxis
                  type="number"
                  dataKey="amount"
                  tickFormatter={(v: number) => formatNumber(v)}
                />
                <YAxis type="category" dataKey="label" width={132} tickLine={false} />
                <ChartTooltip
                  cursor={false}
                  content={
                    <ChartTooltipContent
                      hideLabel
                      formatter={(value, _name, entry) => (
                        <span className="tabular-nums">
                          {String((entry.payload as { label: string }).label)}：
                          {formatTWD(Number(value))}
                        </span>
                      )}
                    />
                  }
                />
                <Bar dataKey="amount" radius={4} isAnimationActive={false}>
                  {moduleRows.map((r, i) => (
                    <Cell
                      key={r.key}
                      fill={CHART_COLORS[i % CHART_COLORS.length] ?? "var(--chart-1)"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ChartContainer>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="font-semibold">分類明細</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            已編列 {formatNumber(budget.filledItemCount)}／{formatNumber(budget.totalItemCount)}{" "}
            項，完成度 {formatPercent(budget.completionRatePercent)}
          </p>
          {categoryRows.length === 0 ? (
            <p className="mt-4 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
              尚無已編列金額的分類。
            </p>
          ) : (
            <div className="mt-3 divide-y">
              {categoryRows.map((c) => (
                <div
                  key={c.expenseCategoryId}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-2 text-sm"
                >
                  <span className="min-w-0 truncate">
                    <span className="mr-2 text-xs text-muted-foreground">
                      {EXPENSE_MODULES.find((m) => m.group === c.moduleGroup)?.short ?? ""}
                    </span>
                    {c.categoryName}
                  </span>
                  <span className="tabular-nums">{formatTWD(c.subtotal)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <OperatingAnalysis />
    </div>
  );
}
