import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Props extends Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> {
  value: number | null;
  onValueChange: (v: number | null) => void;
  suffix?: string;
  invalid?: boolean;
}

/** Group only the integer part; the sign, decimal digits and a trailing decimal point stay intact. */
function formatDraft(raw: string): string {
  const dot = raw.indexOf(".");
  const integer = dot === -1 ? raw : raw.slice(0, dot);
  const grouped = integer.replace(/\B(?=(?:\d{3})+(?!\d))/g, ",");
  return grouped + (dot === -1 ? "" : raw.slice(dot));
}

/** Map a caret in ungrouped input to the same significant character in grouped input. */
function caretAfterSignificantChars(formatted: string, count: number): number {
  if (count <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (formatted[i] === ",") continue;
    seen++;
    if (seen === count) return i + 1;
  }
  return formatted.length;
}

/** Empty input -> null (never NaN). Negative values pass through so the engine can flag them. */
export function NumberInput({
  value,
  onValueChange,
  suffix,
  invalid,
  className,
  onBlur,
  ...rest
}: Props) {
  const [draft, setDraft] = useState(value === null ? "" : formatDraft(String(value)));
  const [focused, setFocused] = useState(false);
  const inputElement = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);

  useEffect(() => {
    if (!focused) setDraft(value === null ? "" : formatDraft(String(value)));
  }, [value, focused]);

  // Restore the caret before paint after React applies the formatted controlled value.
  useLayoutEffect(() => {
    if (pendingCaret.current === null || !inputElement.current) return;
    inputElement.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  });

  return (
    <div className="relative">
      <Input
        {...rest}
        inputMode="decimal"
        value={draft}
        aria-invalid={invalid || undefined}
        className={cn(
          "tabular-nums text-right",
          suffix && "pr-12",
          invalid && "border-destructive",
          className,
        )}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        onChange={(e) => {
          inputElement.current = e.currentTarget;
          const next = e.target.value;
          const caret = e.target.selectionStart;
          const raw = next.replace(/,/g, "");
          const formatted = formatDraft(raw);
          if (caret !== null) {
            const significantBeforeCaret = next.slice(0, caret).replace(/,/g, "").length;
            pendingCaret.current = caretAfterSignificantChars(formatted, significantBeforeCaret);
          }
          setDraft(formatted);
          if (raw.trim() === "") return onValueChange(null);
          const n = Number(raw);
          if (Number.isFinite(n)) onValueChange(n);
        }}
      />
      {suffix && (
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
          {suffix}
        </span>
      )}
    </div>
  );
}
