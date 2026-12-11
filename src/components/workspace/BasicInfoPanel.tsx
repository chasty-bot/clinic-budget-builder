import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { NumberInput } from "@/components/NumberInput";
import { SpecialtyCombobox } from "@/components/SpecialtyCombobox";
import { useWorkspace } from "@/hooks/use-project-workspace";
import type { ClinicProject, ClinicSettings } from "@/types/budget";

const SCALES = ["小型（1–2 診）", "中型（3–5 診）", "大型（6 診以上）"];

export function BasicInfoPanel() {
  const { bundle, update } = useWorkspace();
  const { project: p, settings: s } = bundle;
  const setP = (patch: Partial<ClinicProject>) => update((b) => ({ ...b, project: { ...b.project, ...patch } }));
  const setS = (patch: Partial<ClinicSettings>) => update((b) => ({ ...b, settings: { ...b.settings, ...patch } }));

  return (
    <Card className="p-6">
      <h2 className="mb-1 font-semibold">診所基本資料</h2>
      <p className="mb-5 text-sm text-muted-foreground">變更會自動儲存。</p>
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="b-clinic">診所名稱</Label>
          <Input id="b-clinic" value={p.clinicName} onChange={(e) => setP({ clinicName: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-spec">科別</Label>
          <SpecialtyCombobox id="b-spec" value={p.specialtyName} onChange={(v) => setP({ specialtyName: v })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-city">縣市區域</Label>
          <Input id="b-city" placeholder="例：台北市大安區" value={p.cityDistrict ?? ""} onChange={(e) => setP({ cityDistrict: e.target.value || null })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-ping">預計坪數</Label>
          <NumberInput id="b-ping" suffix="坪" value={s.spaceAreaPing} onValueChange={(v) => setS({ spaceAreaPing: v })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-open">預計開業日</Label>
          <Input id="b-open" type="date" value={s.expectedOpeningDate ?? ""} onChange={(e) => setS({ expectedOpeningDate: e.target.value || null })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-rooms">診間數</Label>
          <NumberInput id="b-rooms" suffix="間" value={s.examRoomsCount} onValueChange={(v) => setS({ examRoomsCount: v })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-staff">員工人數</Label>
          <NumberInput id="b-staff" suffix="人" value={s.staffCount} onValueChange={(v) => setS({ staffCount: v })} />
        </div>
        <div className="space-y-1.5">
          <Label>規模</Label>
          <Select value={s.clinicScale ?? ""} onValueChange={(v) => setS({ clinicScale: v })}>
            <SelectTrigger aria-label="規模"><SelectValue placeholder="選擇規模" /></SelectTrigger>
            <SelectContent>{SCALES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5 md:col-span-2 xl:col-span-3">
          <Label htmlFor="b-notes">備註</Label>
          <Textarea id="b-notes" rows={3} value={s.basicNotes ?? ""} onChange={(e) => setS({ basicNotes: e.target.value || null })} />
        </div>
      </div>
    </Card>
  );
}
