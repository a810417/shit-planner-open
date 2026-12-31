/** 行程金額顯示。幣別存 ISO 4217 代碼（trips.currency），顯示時換成符號。 */

const SYMBOLS: Record<string, string> = {
  TWD: "NT$",
  JPY: "¥",
  USD: "$",
  EUR: "€",
  KRW: "₩",
  GBP: "£",
  THB: "฿",
  HKD: "HK$",
  CNY: "¥",
  SGD: "S$",
  MYR: "RM",
  VND: "₫",
  AUD: "A$",
  PHP: "₱",
  IDR: "Rp",
};

/** 一鍵排程 / 幣別下拉用的候選清單 */
export const CURRENCY_OPTIONS: { code: string; label: string }[] = [
  { code: "TWD", label: "TWD 新台幣" },
  { code: "JPY", label: "JPY 日圓" },
  { code: "KRW", label: "KRW 韓元" },
  { code: "USD", label: "USD 美元" },
  { code: "EUR", label: "EUR 歐元" },
  { code: "GBP", label: "GBP 英鎊" },
  { code: "THB", label: "THB 泰銖" },
  { code: "HKD", label: "HKD 港幣" },
  { code: "CNY", label: "CNY 人民幣" },
  { code: "SGD", label: "SGD 新加坡幣" },
  { code: "MYR", label: "MYR 馬來西亞令吉" },
  { code: "VND", label: "VND 越南盾" },
  { code: "AUD", label: "AUD 澳幣" },
  { code: "PHP", label: "PHP 披索" },
  { code: "IDR", label: "IDR 印尼盾" },
];

export function currencySymbol(code?: string | null): string {
  return SYMBOLS[(code ?? "TWD").toUpperCase()] ?? `${code ?? ""} `;
}

/** 例：formatMoney(900, "JPY") → "¥900" */
export function formatMoney(
  amount: number | null | undefined,
  currency?: string | null,
): string {
  if (amount == null || !Number.isFinite(amount)) return "";
  return `${currencySymbol(currency)}${Math.round(amount).toLocaleString("en-US")}`;
}
