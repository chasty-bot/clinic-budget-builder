const nf = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 });

/** Display-only formatting; never computes amounts. */
export function formatTWD(value: number | null | undefined): string {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return `NT$ ${nf.format(n)}`;
}

export function formatNumber(value: number | null | undefined): string {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return nf.format(n);
}

export function formatPercent(value: number | null | undefined): string {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return `${nf.format(n)}%`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString("zh-TW", { dateStyle: "medium", timeStyle: "short" });
}
