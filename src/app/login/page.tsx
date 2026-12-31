import { IDLE_MINUTES } from "@/lib/session-idle";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ThemeToggle } from "@/components/theme-toggle";
import { LoginForm } from "./login-form";
import { ClearIdleSession } from "@/components/idle-session-guard";

const ERROR_MESSAGES: Record<string, string> = {
  auth_callback_failed: "第三方登入驗證失敗，請再試一次。",
  idle: `超過 ${IDLE_MINUTES} 分鐘沒有操作，已自動登出，請重新登入。`,
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; redirectedFrom?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect("/");
  }

  const { error, redirectedFrom } = await searchParams;
  const initialError = error
    ? (ERROR_MESSAGES[error] ?? decodeURIComponent(error))
    : undefined;

  return (
    <main className="tide-sky relative flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <ClearIdleSession />
      <div className="w-full max-w-md space-y-4">
        <LoginForm initialError={initialError} redirectedFrom={redirectedFrom} />
        <p className="text-center text-xs text-ink-faint">
          登入即表示你同意我們的{" "}
          <Link href="/terms" className="font-bold underline hover:text-brand">
            服務條款
          </Link>{" "}
          與{" "}
          <Link href="/privacy" className="font-bold underline hover:text-brand">
            隱私權政策
          </Link>
        </p>
      </div>
    </main>
  );
}
