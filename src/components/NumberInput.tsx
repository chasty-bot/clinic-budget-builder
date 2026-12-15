import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Props extends Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> {
  value: number | null;
  onValueChange: (v: number | null) => void;
  suffix?: string;
  invalid?: boolean;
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
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(value === null ? "" : String(value));
  }, [value, focused]);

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
          const raw = e.target.value.replace(/,/g, "");
          setDraft(raw);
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
