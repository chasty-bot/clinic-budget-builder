/** Phase 1B form validation (UI layer only, no amount math). Each returns an error message or null. */
export function requiredText(v: string, label: string): string | null {
  return v.trim() === "" ? `${label}為必填，不可空白。` : null;
}

/** null = not filled (allowed); 0 is a valid value. */
export function nonNegative(v: number | null, label: string): string | null {
  if (v === null) return null;
  return v < 0 ? `${label}不得小於 0。` : null;
}

export function nonNegativeInteger(v: number | null, label: string): string | null {
  if (v === null) return null;
  if (v < 0) return `${label}不得小於 0。`;
  return Number.isInteger(v) ? null : `${label}必須為整數。`;
}

export interface ProjectFormRequired {
  projectName: string;
  clinicName: string;
  specialtyName: string;
}

export function validateProjectForm(
  v: ProjectFormRequired,
): Partial<Record<keyof ProjectFormRequired, string>> {
  const errors: Partial<Record<keyof ProjectFormRequired, string>> = {};
  const p = requiredText(v.projectName, "專案名稱");
  const c = requiredText(v.clinicName, "診所名稱");
  const s = requiredText(v.specialtyName, "科別");
  if (p) errors.projectName = p;
  if (c) errors.clinicName = c;
  if (s) errors.specialtyName = s;
  return errors;
}

/** Raw-input checks for budget items; raw values are never overwritten by sanitized ones. */
export function isValidQuantity(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

/** 0 is a legal free/gift price; null, NaN, Infinity, negatives and non-numbers are not. */
export function isValidUnitPrice(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}
