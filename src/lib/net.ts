/**
 * 打免費公開 API（Nominatim / Overpass / Wikimedia / Pexels 等）時帶的 User-Agent。
 * 這些服務的使用政策建議帶可識別的聯絡方式。
 *
 * 聯絡方式可用環境變數 `APP_CONTACT` 覆寫，沒設就帶網站網址。這裡不放任何個人 email。
 */
export const API_USER_AGENT = `SHIT-planner/0.1 (travel itinerary planner; ${
  process.env.APP_CONTACT || "https://shit-planner.vercel.app"
})`;
