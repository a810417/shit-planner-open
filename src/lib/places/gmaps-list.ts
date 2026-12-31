/**
 * Google Maps「已儲存清單」分享連結 → 清單名稱 + 地點（名稱 / 精準座標 / 地點 ID）。
 *
 * ⚠️ 非官方：Google 沒有讀取清單的公開 API。這裡用的是 Google 地圖網頁自己載入清單時
 * 呼叫的內部端點（entitylist/getlist），免金鑰、免費，但 Google 改版就可能失效；
 * 失效時呼叫端會回報「讀不到這個清單」，使用者可改走 Google Takeout 匯入。
 *
 * 隱私：回傳資料含清單擁有者的名字 / 頭像 / Google 帳號 ID —— 一律不取、不存。
 */

import { API_USER_AGENT } from "@/lib/net";
import type { PlaceCategory } from "./types";

export type GoogleListPlace = {
  name: string;
  lat: number;
  lng: number;
  /** 0x…:0x… 格式（跟單筆連結解析出的 place id 同格式，去重用） */
  externalPlaceId: string | null;
  /** https://maps.google.com/?cid=… */
  sourceUrl: string | null;
  note: string | null;
};

export type GoogleList = {
  title: string;
  places: GoogleListPlace[];
};

const LIST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_PLACES_PER_LIST = 500;

/**
 * 從（已展開的）清單網址取出清單 ID。支援：
 *  - https://www.google.com/maps/placelists/list/<id>
 *  - https://www.google.com/maps/@/data=!3m1!4b1!4m3!11m2!2s<id>!3e3（maps.app.goo.gl 展開後）
 */
export function extractGoogleListId(url: string): string | null {
  const m =
    url.match(/\/maps\/placelists\/list\/([A-Za-z0-9_-]+)/) ||
    url.match(/!11m\d+!2s([A-Za-z0-9_-]+)/);
  const id = m?.[1];
  return id && LIST_ID_RE.test(id) ? id : null;
}

/** Google 內部的有號 64 位元整數 → 0x 開頭的無號十六進位 */
function toHex64(v: unknown): string | null {
  try {
    if (typeof v !== "string" || !/^-?\d{1,20}$/.test(v)) return null;
    return `0x${BigInt.asUintN(64, BigInt(v)).toString(16)}`;
  } catch {
    return null;
  }
}

function toUnsigned64(v: unknown): string | null {
  try {
    if (typeof v !== "string" || !/^-?\d{1,20}$/.test(v)) return null;
    return BigInt.asUintN(64, BigInt(v)).toString();
  } catch {
    return null;
  }
}

const str = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

/** 解析 getlist 回傳（純函式，方便測試）。結構不符就回 null。 */
export function parseGoogleListPayload(body: string): GoogleList | null {
  try {
    const json = JSON.parse(body.replace(/^\)\]\}'\s*/, ""));
    const root = Array.isArray(json) ? json[0] : null;
    if (!Array.isArray(root)) return null;
    const title = str(root[4], 60) ?? "Google 清單";
    const rawPlaces: unknown[] = Array.isArray(root[8]) ? root[8] : [];
    const places: GoogleListPlace[] = [];
    for (const p of rawPlaces.slice(0, MAX_PLACES_PER_LIST)) {
      if (!Array.isArray(p)) continue;
      const geo = Array.isArray(p[1]) ? p[1] : null;
      const coords = geo && Array.isArray(geo[5]) ? geo[5] : null;
      const lat = coords ? Number(coords[2]) : NaN;
      const lng = coords ? Number(coords[3]) : NaN;
      const name = str(p[2], 200);
      if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      const ids = geo && Array.isArray(geo[6]) ? geo[6] : [];
      const a = toHex64(ids[0]);
      const b = toHex64(ids[1]);
      const cid = toUnsigned64(ids[1]);
      places.push({
        name,
        lat,
        lng,
        externalPlaceId: a && b ? `${a}:${b}` : null,
        sourceUrl: cid ? `https://maps.google.com/?cid=${cid}` : null,
        note: str(p[3], 500),
      });
    }
    return { title, places };
  } catch {
    return null;
  }
}

/** 抓一個清單；失敗（網路 / 權限 / Google 改版）回 null */
export async function fetchGoogleList(listId: string): Promise<GoogleList | null> {
  if (!LIST_ID_RE.test(listId)) return null;
  try {
    const url =
      "https://www.google.com/maps/preview/entitylist/getlist" +
      `?authuser=0&hl=zh-TW&gl=tw&pb=!1m4!1s${listId}!2e1!3m1!1e1!2e2!3e2!4i${MAX_PLACES_PER_LIST}!16b1`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": API_USER_AGENT,
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.7",
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return parseGoogleListPayload(await res.text());
  } catch {
    return null;
  }
}

/**
 * 從清單名稱猜整份清單的分類（「泰國美食」→ 餐廳、「咖啡廳清單」→ 咖啡廳）。
 * 猜不到回 null，呼叫端改用店名逐筆猜。順序有意義：先比較具體的類別。
 */
const LIST_TITLE_RULES: [RegExp, PlaceCategory][] = [
  [/按摩|足療|腳底|美容|美甲|美髮|\bspa\b|massage|beauty|nail|エステ|マッサージ/i, "beauty"],
  [/飯店|酒店|住宿|旅館|民宿|hotel|hostel|stay|resort|ホテル/i, "hotel"],
  [/咖啡|cafe|café|coffee|カフェ/i, "cafe"],
  [/甜點|甜品|dessert|sweets|スイーツ/i, "dessert"],
  [/早午餐|brunch/i, "brunch"],
  [/麵包|烘焙|bakery|パン/i, "bakery"],
  [/酒吧|居酒屋|bar\b|pub|酒/i, "bar"],
  [/夜市|小吃|街頭|street\s*food|屋台/i, "street_food"],
  [/購物|逛街|shopping|市集|market/i, "shopping"],
  [/景點|觀光|打卡|sightseeing|attraction|spot|観光/i, "attraction"],
  [/美食|餐廳|吃|food|restaurant|eat|グルメ|ランチ|ディナー/i, "restaurant"],
];

export function inferListCategory(title: string): PlaceCategory | null {
  for (const [re, cat] of LIST_TITLE_RULES) if (re.test(title)) return cat;
  return null;
}
