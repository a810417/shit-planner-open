"use client";

import type { ComponentProps, ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = Omit<ComponentProps<"button">, "type"> & {
  /** 平常顯示在文字前面的圖示；處理中會換成轉圈 */
  icon?: ReactNode;
  /** 處理中顯示的文字；沒給就維持原本的內容 */
  pendingLabel?: ReactNode;
};

/**
 * 表單送出按鈕：按下後立刻鎖住並顯示「處理中」，避免使用者以為沒反應而連點。
 * 放在 <form action={serverAction}> 裡使用；新的表單一律用這顆，不要直接寫 <button type="submit">。
 */
export function SubmitButton({
  icon,
  pendingLabel,
  className,
  disabled,
  children,
  ...rest
}: Props) {
  const { pending } = useFormStatus();
  return (
    <button
      {...rest}
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending}
      className={cn("disabled:cursor-not-allowed disabled:opacity-60", className)}
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : icon}
      {pending ? (pendingLabel ?? children) : children}
    </button>
  );
}
