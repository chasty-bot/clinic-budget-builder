import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Props extends Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> {
  value: number | null;
  onValueChange: (v: number | null) => void;
  suffix?: string;
  invalid?: boolean;
}

/**
 * Turns typed or pasted text into plain number text: full-width digits, comma, point and minus
 * become their half-width forms, and grouping commas and a prefix NT$ / $ sign are dropped.
 * Only surrounding whitespace and whitespace after the currency sign are dropped; anything else
 * is left as it is, so unrecognised text never turns into a number.
 */
function normalizeNumericText(text: string): string {
  return text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/．/g, ".")
    .replace(/[－−]/g, "-")
    .trim()
    .replace(/^(?:NT|ＮＴ)?[$＄]\s*/i, "")
    .replace(/[,，]/g, "");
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
  onCompositionStart,
  onCompositionEnd,
  ...rest
}: Props) {
  const [draft, setDraft] = useState(value === null ? "" : formatDraft(String(value)));
  const [focused, setFocused] = useState(false);
  const inputElement = useRef<HTMLInputElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const composing = useRef(false);

  /** Format what is in the field, keep the caret on the same character, and emit the number. */
  const commit = (el: HTMLInputElement) => {
    inputElement.current = el;
    const next = el.value;
    const caret = el.selectionStart;
    const raw = normalizeNumericText(next);
    const formatted = formatDraft(raw);
    if (caret !== null) {
      const significantBeforeCaret = normalizeNumericText(next.slice(0, caret)).length;
      pendingCaret.current = caretAfterSignificantChars(formatted, significantBeforeCaret);
    }
    setDraft(formatted);
    if (raw === "") return onValueChange(null);
    const n = Number(raw);
    if (Number.isFinite(n)) onValueChange(n);
  };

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
          // While an input method is composing, leave its text alone: no formatting, no number.
          if (composing.current || (e.nativeEvent as InputEvent).isComposing) {
            setDraft(e.target.value);
            return;
          }
          commit(e.currentTarget);
        }}
        onCompositionStart={(e) => {
          composing.current = true;
          onCompositionStart?.(e);
        }}
        onCompositionEnd={(e) => {
          composing.current = false;
          commit(e.currentTarget);
          onCompositionEnd?.(e);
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
