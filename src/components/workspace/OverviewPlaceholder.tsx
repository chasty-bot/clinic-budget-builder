import { ArrowDown, CheckCircle2, CircleAlert, Info, LayoutDashboard } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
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
    </div>
  );
}
