import { useState } from "react";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { COMMON_SPECIALTY_TEMPLATES } from "@/types/budget";
import { cn } from "@/lib/utils";

export function SpecialtyCombobox({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const typed = search.trim();
  const isTemplate = COMMON_SPECIALTY_TEMPLATES.includes(typed);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setSearch("");
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className={cn("truncate", !value && "text-muted-foreground")}>
            {value || "選擇或輸入科別"}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
        <Command>
          <CommandInput
            placeholder="搜尋或輸入自訂科別…"
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>沒有符合的常用科別</CommandEmpty>
            {typed && !isTemplate && (
              <CommandGroup heading="自訂">
                <CommandItem value={`__custom__${typed}`} onSelect={() => pick(typed)}>
                  <Plus className="mr-2 h-4 w-4" />
                  使用自訂科別「{typed}」
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup heading="常用科別">
              {COMMON_SPECIALTY_TEMPLATES.map((s) => (
                <CommandItem key={s} value={s} onSelect={() => pick(s)}>
                  <Check
                    className={cn("mr-2 h-4 w-4", value === s ? "opacity-100" : "opacity-0")}
                  />
                  {s}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
