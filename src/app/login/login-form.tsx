"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { ChevronDown, Loader2, Lock, Mail, Plane } from "lucide-react";
import { login, signup, signInWithGoogle, type AuthState } from "./actions";
import { Turnstile } from "@/components/turnstile";
import { cn } from "@/lib/utils";

const initialState: AuthState = {};

function SubmitButton({ mode }: { mode: "login" | "signup" }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="tide-btn w-full !py-3.5">
      {pending && <Loader2 className="size-4 animate-spin" />}
      {mode === "login" ? "登入 SIGN IN" : "建立帳號 CREATE"}
    </button>
  );
}

function GoogleButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={cn(
        "flex w-full items-center justify-center gap-3 rounded-[999px] px-4 py-3.5",
        "border border-line bg-surface text-sm font-bold text-ink shadow-[var(--shadow-1)]",
        "transition hover:brightness-[0.99]",
        "disabled:cursor-not-allowed disabled:opacity-60",
      )}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <GoogleIcon className="size-5" />
      )}
      使用 Google 繼續
    </button>
  );
}

export function LoginForm({
  initialError,
  redirectedFrom,
}: {
  initialError?: string;
  redirectedFrom?: string;
}) {
  const [showEmail, setShowEmail] = useState(false);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [state, formAction] = useActionState(
    mode === "login" ? login : signup,
    initialState,
  );

  const errorText = state.error ?? initialError;

  return (
    <div className="w-full max-w-sm rounded-none border-0 bg-transparent p-0 shadow-none sm:max-w-md sm:rounded-[32px] sm:border sm:border-line sm:bg-surface sm:p-9 sm:shadow-[var(--shadow-2)]">
      <div className="mb-8 flex flex-col items-center text-center">
        <div
          className="mb-4 flex size-14 items-center justify-center rounded-[20px] text-white"
          style={{
            backgroundImage: "linear-gradient(140deg,#17bfb4,#0b6e7f)",
            boxShadow: "0 10px 22px rgba(11,110,127,.32)",
          }}
        >
          <Plane className="size-7" />
        </div>
        <div className="tide-eyebrow mb-2">Sharing Happy Interactive Trip</div>
        <h1 className="text-3xl font-bold tracking-tight text-ink">SHIT!</h1>
        {/* 一行放不下就在語意斷點換行（不用逗號），不要讓瀏覽器把「程。」擠到下一行 */}
        <p className="mt-2 text-sm text-ink-soft">
          <span className="block">把想去的地方</span>
          <span className="block">排成一趟真的旅程</span>
        </p>
      </div>

      {errorText && (
        <p
          className="mb-4 rounded-2xl px-4 py-2.5 text-sm font-medium"
          style={{ background: "var(--coral-tint)", color: "var(--danger)" }}
        >
          {errorText}
        </p>
      )}

      {/* 主要登入方式：Google */}
      <form action={signInWithGoogle}>
        {redirectedFrom && (
          <input type="hidden" name="redirectedFrom" value={redirectedFrom} />
        )}
        <GoogleButton />
      </form>

      <div className="my-4 flex items-center gap-3 text-xs text-ink-faint">
        <span className="h-px flex-1 bg-line" />或<span className="h-px flex-1 bg-line" />
      </div>

      {/* 次要：Email / 密碼 */}
      <button
        type="button"
        onClick={() => setShowEmail((v) => !v)}
        aria-expanded={showEmail}
        className="flex w-full items-center justify-center gap-1.5 rounded-2xl py-2 text-sm font-bold text-ink-faint transition hover:text-ink-soft"
      >
        用 Email 登入 / 註冊
        <ChevronDown
          className={cn("size-4 transition-transform", showEmail && "rotate-180")}
        />
      </button>

      {showEmail && (
        <div className="mt-3 border-t border-line pt-5">
          {/* 登入 / 註冊切換 */}
          <div
            className="mb-5 grid grid-cols-2 gap-1 rounded-[999px] p-1"
            style={{ background: "var(--surface-3)" }}
          >
            {(["login", "signup"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  "rounded-[999px] px-3 py-2 text-sm font-bold transition",
                  mode === m
                    ? "bg-surface text-ink shadow-[var(--shadow-1)]"
                    : "text-ink-faint hover:text-ink-soft",
                )}
              >
                {m === "login" ? "登入" : "註冊"}
              </button>
            ))}
          </div>

          <form action={formAction} className="space-y-4">
            {redirectedFrom && (
              <input type="hidden" name="redirectedFrom" value={redirectedFrom} />
            )}
            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-ink-soft">
                Email
              </span>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-ink-faint" />
                <input
                  type="email"
                  name="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  className="tide-field !pl-11"
                />
              </div>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-sm font-bold text-ink-soft">
                密碼
              </span>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-ink-faint" />
                <input
                  type="password"
                  name="password"
                  required
                  minLength={mode === "signup" ? 8 : undefined}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  placeholder={mode === "signup" ? "至少 8 碼" : "••••••••"}
                  className="tide-field !pl-11"
                />
              </div>
            </label>

            {state.message && (
              <p
                className="rounded-2xl px-4 py-2.5 text-sm font-medium"
                style={{ background: "var(--brand-tint)", color: "var(--brand-strong)" }}
              >
                {state.message}
              </p>
            )}

            {/* 驗證碼只能用一次：每次送出後（state 改變）換一個新的 */}
            <Turnstile resetKey={state} />

            <SubmitButton mode={mode} />
          </form>
        </div>
      )}
    </div>
  );
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.08-1.92 3.27-4.74 3.27-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.18a11 11 0 0 0 0 9.86l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1a11 11 0 0 0-9.82 6.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
      />
    </svg>
  );
}
