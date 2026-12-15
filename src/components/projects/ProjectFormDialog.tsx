import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { SpecialtyCombobox } from "@/components/SpecialtyCombobox";
import { PROJECT_STATUS_LABELS } from "@/lib/projectStore";
import { validateProjectForm } from "@/lib/validation";
import type { ClinicProject, ProjectStatus } from "@/types/budget";

export interface ProjectFormValues {
  projectName: string;
  clinicName: string;
  specialtyName: string;
  projectCode: string;
  cityDistrict: string;
  consultantName: string;
  notes: string;
  status: ProjectStatus;
}

const empty: ProjectFormValues = {
  projectName: "",
  clinicName: "",
  specialtyName: "",
  projectCode: "",
  cityDistrict: "",
  consultantName: "",
  notes: "",
  status: "planning",
};

export function ProjectFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial?: ClinicProject | null;
  onSubmit: (v: ProjectFormValues) => void;
}) {
  const [v, setV] = useState<ProjectFormValues>(empty);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!open) return;
    setTouched(false);
    setV(
      initial
        ? {
            projectName: initial.projectName,
            clinicName: initial.clinicName,
            specialtyName: initial.specialtyName,
            projectCode: initial.projectCode ?? "",
            cityDistrict: initial.cityDistrict ?? "",
            consultantName: initial.consultantName ?? "",
            notes: initial.notes ?? "",
            status: initial.status,
          }
        : empty,
    );
  }, [open, initial]);

  const set = <K extends keyof ProjectFormValues>(k: K, val: ProjectFormValues[K]) =>
    setV((p) => ({ ...p, [k]: val }));
  const errors = validateProjectForm(v);
  const valid = Object.keys(errors).length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{initial ? "編輯專案資訊" : "新增開辦專案"}</DialogTitle>
          <DialogDescription>
            {initial ? "更新專案基本資訊。" : "建立後將以預設週轉金 3 個月、預備金 10% 初始化。"}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (valid)
              onSubmit({
                ...v,
                projectName: v.projectName.trim(),
                clinicName: v.clinicName.trim(),
                specialtyName: v.specialtyName.trim(),
              });
          }}
        >
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="pf-name">專案名稱 *</Label>
            <Input
              id="pf-name"
              value={v.projectName}
              onChange={(e) => set("projectName", e.target.value)}
              aria-invalid={touched && !!errors.projectName}
            />
            {touched && errors.projectName && (
              <p className="text-xs text-destructive">{errors.projectName}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-clinic">診所名稱 *</Label>
            <Input
              id="pf-clinic"
              value={v.clinicName}
              onChange={(e) => set("clinicName", e.target.value)}
              aria-invalid={touched && !!errors.clinicName}
            />
            {touched && errors.clinicName && (
              <p className="text-xs text-destructive">{errors.clinicName}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-spec">科別 *</Label>
            <SpecialtyCombobox
              id="pf-spec"
              value={v.specialtyName}
              onChange={(s) => set("specialtyName", s)}
            />
            {touched && errors.specialtyName && (
              <p className="text-xs text-destructive">{errors.specialtyName}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-code">案號</Label>
            <Input
              id="pf-code"
              value={v.projectCode}
              onChange={(e) => set("projectCode", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-city">縣市區域</Label>
            <Input
              id="pf-city"
              value={v.cityDistrict}
              onChange={(e) => set("cityDistrict", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-consult">顧問</Label>
            <Input
              id="pf-consult"
              value={v.consultantName}
              onChange={(e) => set("consultantName", e.target.value)}
            />
          </div>
          {initial && (
            <div className="space-y-1.5">
              <Label>狀態</Label>
              <Select value={v.status} onValueChange={(s) => set("status", s as ProjectStatus)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(PROJECT_STATUS_LABELS).map(([k, l]) => (
                    <SelectItem key={k} value={k}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="pf-notes">備註</Label>
            <Textarea
              id="pf-notes"
              rows={2}
              value={v.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </div>
          {touched && !valid && (
            <p className="text-sm text-destructive sm:col-span-2">
              請填寫專案名稱、診所名稱與科別。
            </p>
          )}
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit">{initial ? "儲存變更" : "建立並進入"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
