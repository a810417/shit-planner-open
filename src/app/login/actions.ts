"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { ACTIVE_COOKIE, activeCookieOptions } from "@/lib/session-idle";
import { createClient } from "@/lib/supabase/server";
import { resolveHomePath } from "@/lib/auth";

export type AuthState = {
  error?: string;
  message?: string;
};

function readCredentials(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  return { email, password };
}

/** Turnstile 驗證碼（由 Supabase Auth 驗證；沒設定 Turnstile 時是 undefined） */
function readCaptcha(formData: FormData): string | undefined {
  return String(formData.get("cf-turnstile-response") ?? "").slice(0, 2048) || undefined;
}

async function getOrigin() {
  const h = await headers();
  return (
    h.get("origin") ??
    process.env.NEXT_PUBLIC_SITE_URL ??
    "http://localhost:3000"
  );
}

/** Email + 密碼登入 */
export async function login(
  _prevState: AuthState,
  formData: FormData,
): Promise<AuthState> {
  const { email, password } = readCredentials(formData);
  if (!email || !password) {
    return { error: "請輸入 Email 與密碼。" };
  }

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: readCaptcha(formData) },
  });
  if (error) {
    return { error: error.message };
  }

  // 登入成功 = 一次活動，開始閒置計時（proxy 之後每個請求都會延長）
  (await cookies()).set(ACTIVE_COOKIE, String(Date.now()), activeCookieOptions());

  const redirectedFrom = String(formData.get("redirectedFrom") ?? "") || null;
  const dest = user ? await resolveHomePath(supabase, redirectedFrom) : "/explore";

  revalidatePath("/", "layout");
  redirect(dest);
}

/** Email + 密碼註冊 */
export async function signup(
  _prevState: AuthState,
  formData: FormData,
): Promise<AuthState> {
  const { email, password } = readCredentials(formData);
  if (!email || !password) {
    return { error: "請輸入 Email 與密碼。" };
  }
  if (password.length < 8) {
    return { error: "密碼至少 8 碼。" };
  }

  const supabase = await createClient();
  const origin = await getOrigin();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${origin}/auth/callback`,
      captchaToken: readCaptcha(formData),
    },
  });
  if (error) {
    return { error: error.message };
  }

  return { message: "註冊信已寄出，請到信箱點擊連結完成驗證後再登入。" };
}

/** Google OAuth：取得授權 URL 後轉導 */
export async function signInWithGoogle(formData: FormData): Promise<void> {
  const supabase = await createClient();
  const origin = await getOrigin();

  const redirectedFrom = String(formData.get("redirectedFrom") ?? "").trim();
  const next = redirectedFrom || "/";

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  });

  if (error) {
    redirect(`/login?error=${encodeURIComponent(error.message)}`);
  }
  if (data?.url) {
    redirect(data.url);
  }
}

/** 登出 */
export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  (await cookies()).delete(ACTIVE_COOKIE);
  revalidatePath("/", "layout");
  redirect("/login");
}
