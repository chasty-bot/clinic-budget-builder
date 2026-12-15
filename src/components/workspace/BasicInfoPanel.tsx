import { useEffect, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { NumberInput } from "@/components/NumberInput";
import { SpecialtyCombobox } from "@/components/SpecialtyCombobox";
import { useWorkspace } from "@/hooks/use-project-workspace";
import { nonNegative, nonNegativeInteger, requiredText } from "@/lib/validation";
import type { ClinicProject, ClinicSettings } from "@/types/budget";

const SCALES = ["小型（1–2 診）", "中型（3–5 診）", "大型（6 診以上）"];

export function BasicInfoPanel() {
  const { bundle, update } = useWorkspace();
  const { project: p, settings: s } = bundle;
  const setP = (patch: Partial<ClinicProject>) =>
    update((b) => ({ ...b, project: { ...b.project, ...patch } }));
  const setS = (patch: Partial<ClinicSettings>) =>
    update((b) => ({ ...b, settings: { ...b.settings, ...patch } }));

  // Invalid input stays in the field with an error and never reaches the saved bundle.
  const [clinicDraft, setClinicDraft] = useState(p.clinicName);
  const [specDraft, setSpecDraft] = useState(p.specialtyName);
  const [numErr, setNumErr] = useState<Record<string, string | null>>({});
  useEffect(() => setClinicDraft(p.clinicName), [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setSpecDraft(p.specialtyName), [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const clinicErr = requiredText(clinicDraft, "診所名稱");
  const specErr = requiredText(specDraft, "科別");

  const setNum = (
    key: "spaceAreaPing" | "examRoomsCount" | "staffCount",
    v: number | null,
    err: string | null,
  ) => {
    setNumErr((e) => ({ ...e, [key]: err }));
    if (!err) setS({ [key]: v });
  };
  const ErrorText = ({ id, msg }: { id: string; msg: string | null | undefined }) =>
    msg ? (
      <p id={id} className="text-xs text-destructive" role="alert">
        {msg}
      </p>
    ) : null;

  return (
    <Card className="p-6">
      <h2 className="mb-1 font-semibold">診所基本資料</h2>
      <p className="mb-5 text-sm text-muted-foreground">變更會自動儲存。</p>
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="b-clinic">診所名稱 *</Label>
          <Input
            id="b-clinic"
            value={clinicDraft}
            aria-invalid={!!clinicErr || undefined}
            aria-describedby="b-clinic-err"
            className={clinicErr ? "border-destructive" : undefined}
            onChange={(e) => {
              setClinicDraft(e.target.value);
              if (!requiredText(e.target.value, "診所名稱")) setP({ clinicName: e.target.value });
            }}
          />
          <ErrorText id="b-clinic-err" msg={clinicErr} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-spec">科別 *</Label>
          <SpecialtyCombobox
            id="b-spec"
            value={specDraft}
            onChange={(v) => {
              setSpecDraft(v);
              if (!requiredText(v, "科別")) setP({ specialtyName: v });
            }}
          />
          <ErrorText id="b-spec-err" msg={specErr} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-city">縣市區域</Label>
          <Input
            id="b-city"
            placeholder="例：台北市大安區"
            value={p.cityDistrict ?? ""}
            onChange={(e) => setP({ cityDistrict: e.target.value || null })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-ping">預計坪數</Label>
          <NumberInput
            id="b-ping"
            suffix="坪"
            value={s.spaceAreaPing}
            invalid={!!numErr["spaceAreaPing"]}
            onBlur={() => setNumErr((e) => ({ ...e, spaceAreaPing: null }))}
            onValueChange={(v) => setNum("spaceAreaPing", v, nonNegative(v, "預計坪數"))}
          />
          <ErrorText id="b-ping-err" msg={numErr["spaceAreaPing"]} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-open">預計開業日</Label>
          <Input
            id="b-open"
            type="date"
            value={s.expectedOpeningDate ?? ""}
            onChange={(e) => setS({ expectedOpeningDate: e.target.value || null })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-rooms">診間數</Label>
          <NumberInput
            id="b-rooms"
            suffix="間"
            value={s.examRoomsCount}
            invalid={!!numErr["examRoomsCount"]}
            onBlur={() => setNumErr((e) => ({ ...e, examRoomsCount: null }))}
            onValueChange={(v) => setNum("examRoomsCount", v, nonNegativeInteger(v, "診間數"))}
          />
          <ErrorText id="b-rooms-err" msg={numErr["examRoomsCount"]} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="b-staff">員工人數</Label>
          <NumberInput
            id="b-staff"
            suffix="人"
            value={s.staffCount}
            invalid={!!numErr["staffCount"]}
            onBlur={() => setNumErr((e) => ({ ...e, staffCount: null }))}
            onValueChange={(v) => setNum("staffCount", v, nonNegativeInteger(v, "員工人數"))}
          />
          <ErrorText id="b-staff-err" msg={numErr["staffCount"]} />
        </div>
        <div className="space-y-1.5">
          <Label>規模</Label>
          <Select value={s.clinicScale ?? ""} onValueChange={(v) => setS({ clinicScale: v })}>
            <SelectTrigger aria-label="規模">
              <SelectValue placeholder="選擇規模" />
            </SelectTrigger>
            <SelectContent>
              {SCALES.map((x) => (
                <SelectItem key={x} value={x}>
                  {x}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5 md:col-span-2 xl:col-span-3">
          <Label htmlFor="b-notes">備註</Label>
          <Textarea
            id="b-notes"
            rows={3}
            value={s.basicNotes ?? ""}
            onChange={(e) => setS({ basicNotes: e.target.value || null })}
          />
        </div>
      </div>
    </Card>
  );
}
