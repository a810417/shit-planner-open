import { Loader2 } from "lucide-react";

/** 換頁時先顯示載入中，讓使用者知道點擊有成功 */
export default function Loading() {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 py-24 text-sm font-bold text-ink-faint"
    >
      <Loader2 className="size-5 animate-spin" />
      載入中…
    </div>
  );
}
