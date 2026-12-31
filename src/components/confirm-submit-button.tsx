"use client";

import type { ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = ComponentProps<"button"> & {
  /** 按下後跳出的確認訊息；使用者取消就不送出 */
  confirmMessage: string;
};

/**
 * 表單送出前先 window.confirm 的按鈕。用在刪除、退出這種不可逆動作。
 * 放在 <form action={serverAction}> 裡當 submit 用。
 */
export function ConfirmSubmitButton({
  confirmMessage,
  className,
  children,
  ...rest
}: Props) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      onClick={(e) => {
        if (!window.confirm(confirmMessage)) e.preventDefault();
      }}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...rest}
    >
      {pending && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}
