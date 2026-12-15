import { LayoutDashboard } from "lucide-react";
import { Card } from "@/components/ui/card";

export function OverviewPlaceholder() {
  return (
    <Card className="flex flex-col items-center gap-3 border-dashed p-14 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-primary">
        <LayoutDashboard className="h-6 w-6" />
      </div>
      <h2 className="text-lg font-semibold">Phase 1C 開辦預算總覽將於下一階段啟用</h2>
      <p className="max-w-md text-sm text-muted-foreground">
        總覽儀表板與圖表尚未開放。請先於各模組完成費用編列，資料將自動暫存於此瀏覽器。
      </p>
    </Card>
  );
}
