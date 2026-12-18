import { Info, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { NumberInput } from "@/components/NumberInput";
import { useWorkspace } from "@/hooks/use-project-workspace";
import { formatTWD } from "@/lib/format";
import type { ClinicSettings, ContingencyType, FundingSource, FundingType } from "@/types/budget";

const FUNDING_TYPE_LABELS: Record<FundingType, string> = {
  equity_owner: "自有資金",
  bank_loan: "銀行借款",
  other_investment: "其他投資",
};

function ReadOnlyAmount({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="rounded-lg bg-secondary p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{formatTWD(value)}</p>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export function WorkingCapitalPanel() {
  const { bundle, budget, update } = useWorkspace();
  const s = bundle.settings;
  const setS = (patch: Partial<ClinicSettings>) =>
    update((b) => ({ ...b, settings: { ...b.settings, ...patch } }));
  const setF = (id: string, patch: Partial<FundingSource>) =>
    update((b) => ({
      ...b,
      fundingSources: b.fundingSources.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    }));

  return (
    <div className="space-y-4">
      <Card className="p-6">
        <h2 className="font-semibold">營運週轉金</h2>
        <div className="mt-4 grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="wc-monthly">每月週轉金</Label>
            <NumberInput
              id="wc-monthly"
              suffix="NT$"
              value={s.monthlyWorkingCapital}
              onValueChange={(v) => setS({ monthlyWorkingCapital: v })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wc-months">準備月數</Label>
            <NumberInput
              id="wc-months"
              suffix="個月"
              value={s.reserveMonths}
              onValueChange={(v) => setS({ reserveMonths: v })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wc-other">其他未分類資金</Label>
            <NumberInput
              id="wc-other"
              suffix="NT$"
              value={s.otherUnclassifiedFunds}
              onValueChange={(v) => setS({ otherUnclassifiedFunds: v })}
            />
          </div>
          <ReadOnlyAmount
            label="週轉金合計"
            value={budget.workingCapitalTotal}
            note="不計入指標 A／B"
          />
        </div>
      </Card>

      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">預備金</h2>
            <p className="text-sm text-primary">計算基礎：指標 A（一次性開辦支出）</p>
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            value={s.contingencyType}
            onValueChange={(v) =>
              v &&
              setS({
                contingencyType: v as ContingencyType,
                contingencyBase: "indicator_a_one_time",
              })
            }
          >
            <ToggleGroupItem value="percent">百分比</ToggleGroupItem>
            <ToggleGroupItem value="fixed">固定金額</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="mt-4 grid gap-5 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="ct-value">
              {s.contingencyType === "percent" ? "預備金比例" : "預備金金額"}
            </Label>
            <NumberInput
              id="ct-value"
              suffix={s.contingencyType === "percent" ? "%" : "NT$"}
              value={
                s.contingencyType === "percent"
                  ? s.contingencyPercentValue
                  : s.contingencyFixedValue
              }
              onValueChange={(v) =>
                setS(
                  s.contingencyType === "percent"
                    ? { contingencyPercentValue: v }
                    : { contingencyFixedValue: v },
                )
              }
            />
          </div>
          <ReadOnlyAmount label="計算基礎金額（指標 A）" value={budget.contingencyBaseAmount} />
          <ReadOnlyAmount label="預備金" value={budget.contingencyAmount} />
        </div>
      </Card>

      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">資金來源</h2>
          <Button
            size="sm"
            onClick={() =>
              update((b) => ({
                ...b,
                fundingSources: [
                  ...b.fundingSources,
                  {
                    id: crypto.randomUUID(),
                    clinicProjectId: b.project.id,
                    sourceName: "",
                    fundingType: "equity_owner",
                    committedAmount: null,
                    notes: null,
                  },
                ],
              }))
            }
          >
            <Plus className="mr-1 h-4 w-4" />
            新增資金來源
          </Button>
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
          <Info className="h-4 w-4 shrink-0 text-primary" />
          借款與自有資金不會減少開辦成本，僅用於比對資金缺口。
        </p>

        <div className="mt-4 space-y-3">
          {bundle.fundingSources.length === 0 && (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              尚未新增資金來源
            </p>
          )}
          {bundle.fundingSources.map((f) => (
            <div
              key={f.id}
              className="grid gap-3 rounded-lg border p-3 md:grid-cols-[minmax(0,1.4fr)_10rem_minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1.2fr)_10rem_12rem_minmax(0,1fr)_auto]"
            >
              <Input
                aria-label="來源名稱"
                placeholder="來源名稱"
                value={f.sourceName}
                onChange={(e) => setF(f.id, { sourceName: e.target.value })}
              />
              <Select
                value={f.fundingType}
                onValueChange={(v) => setF(f.id, { fundingType: v as FundingType })}
              >
                <SelectTrigger aria-label="資金類型">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(FUNDING_TYPE_LABELS).map(([k, l]) => (
                    <SelectItem key={k} value={k}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <NumberInput
                aria-label="承諾金額"
                suffix="NT$"
                value={f.committedAmount}
                onValueChange={(v) => setF(f.id, { committedAmount: v })}
              />
              <Input
                aria-label="備註"
                placeholder="備註"
                className="md:col-span-3 xl:col-span-1"
                value={f.notes ?? ""}
                onChange={(e) => setF(f.id, { notes: e.target.value || null })}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label="刪除資金來源"
                className="md:col-start-4 md:row-start-1 xl:col-start-auto"
                onClick={() =>
                  update((b) => ({
                    ...b,
                    fundingSources: b.fundingSources.filter((x) => x.id !== f.id),
                  }))
                }
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <ReadOnlyAmount label="自有資金" value={budget.fundingSources.equityOwnerTotal} />
          <ReadOnlyAmount label="銀行借款" value={budget.fundingSources.bankLoanTotal} />
          <ReadOnlyAmount label="其他投資" value={budget.fundingSources.otherInvestmentTotal} />
          <ReadOnlyAmount label="規劃資金合計" value={budget.fundingSources.totalPlannedFunding} />
        </div>
      </Card>
    </div>
  );
}
