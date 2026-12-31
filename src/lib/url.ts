/**
 * 使用者提供的網址一律先過這裡，只放行 http(s) 絕對網址。
 * 擋掉 javascript: / data: / vbscript: / file: 這類會造成 XSS 或本機讀檔的 scheme。
 */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s || s.length > 2048) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}
