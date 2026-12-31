/**
 * 用免費來源推斷口袋名單分類，取代需綁卡的 Google Place Details API。
 * 訊號來源（全免費）：
 *   1. Nominatim jsonv2 回應的 category(class) + type，例：amenity/restaurant、tourism/hotel
 *   2. 店名關鍵字（中 / 英 / 日）兜底
 * 判不準一律回 "other"，讓使用者在表單手動改。
 */

import type { PlaceCategory } from "./types";

/** class=amenity, type=restaurant → "amenity=restaurant" */
export function osmTypeToken(
  cls?: string | null,
  type?: string | null,
): string | null {
  if (!cls || !type) return null;
  return `${cls}=${type}`;
}

/** OSM class=type 完整比對表 */
const BY_TOKEN: Record<string, PlaceCategory> = {
  // amenity
  "amenity=restaurant": "restaurant",
  "amenity=fast_food": "street_food",
  "amenity=food_court": "street_food",
  "amenity=cafe": "cafe",
  "amenity=ice_cream": "dessert",
  "amenity=bar": "bar",
  "amenity=pub": "bar",
  "amenity=biergarten": "bar",
  "amenity=nightclub": "bar",
  "amenity=marketplace": "street_food",
  "amenity=place_of_worship": "attraction",
  "amenity=theatre": "attraction",
  "amenity=cinema": "attraction",
  // shop
  "shop=bakery": "bakery",
  "shop=pastry": "dessert",
  "shop=confectionery": "dessert",
  "shop=chocolate": "dessert",
  "shop=coffee": "cafe",
  "shop=mall": "shopping",
  "shop=department_store": "shopping",
  "shop=supermarket": "shopping",
  "shop=massage": "beauty",
  "shop=beauty": "beauty",
  "shop=hairdresser": "beauty",
  "leisure=spa": "beauty",
  "amenity=spa": "beauty",
  "leisure=sauna": "beauty",
  // tourism
  "tourism=hotel": "hotel",
  "tourism=hostel": "hotel",
  "tourism=guest_house": "hotel",
  "tourism=motel": "hotel",
  "tourism=apartment": "hotel",
  "tourism=chalet": "hotel",
  "tourism=museum": "attraction",
  "tourism=gallery": "attraction",
  "tourism=attraction": "attraction",
  "tourism=viewpoint": "attraction",
  "tourism=artwork": "attraction",
  "tourism=theme_park": "attraction",
  "tourism=zoo": "attraction",
  "tourism=aquarium": "attraction",
  // leisure / historic / natural
  "leisure=park": "attraction",
  "leisure=garden": "attraction",
  "historic=castle": "attraction",
  "historic=monument": "attraction",
  "historic=memorial": "attraction",
  "historic=ruins": "attraction",
  "historic=temple": "attraction",
};

/** 抓不到完整 token 時，退而用 class 粗判 */
const BY_CLASS: Record<string, PlaceCategory> = {
  tourism: "attraction",
  historic: "attraction",
  leisure: "attraction",
  natural: "attraction",
  shop: "shopping",
};

const NAME_HINTS: [RegExp, PlaceCategory][] = [
  [/按摩|足療|腳底|指壓|美容|美甲|美髮|美睫|護膚|\bspa\b|massage|reflexology|nail|beauty|エステ|マッサージ|ネイル|스파|마사지/i, "beauty"],
  [/hotel|inn\b|hostel|resort|ホテル|旅館|飯店|酒店|民宿|hostal/i, "hotel"],
  [/cafe|café|coffee|roast|カフェ|咖啡|珈琲/i, "cafe"],
  [/bakery|boulangerie|パン|ベーカリー|麵包|烘焙/i, "bakery"],
  [/dessert|sweets|patisserie|gelato|スイーツ|甜點|甜品|パフェ/i, "dessert"],
  [/\bbar\b|izakaya|pub\b|tavern|居酒屋|酒場|バー/i, "bar"],
  [/museum|gallery|美術館|博物館|記念館|紀念館/i, "attraction"],
  [/market|bazaar|市場|夜市|屋台|マーケット/i, "street_food"],
  [/mall|shopping|百貨|商場|アウトレット|outlet/i, "shopping"],
  [
    /shrine|temple|jinja|jingu|taisha|-?ji$|-?dera|tera\b|神社|神宮|[^\p{L}]寺|大社|城跡|castle|-?jo$|park|公園|garden|庭園|tower|タワー|展望/iu,
    "attraction",
  ],
];

export type InferInput = {
  osmClass?: string | null;
  osmType?: string | null;
  /** 額外字串線索：店名 / 地址 */
  hint?: string | null;
};

export type InferResult = {
  category: PlaceCategory;
  /** 存進 saved_places.raw_types 的原始標記 */
  rawTypes: string[];
  /** 有沒有用到明確訊號（false = 純兜底或猜不到，UI 可提示使用者確認） */
  confident: boolean;
};

export function inferCategory(input: InferInput): InferResult {
  const token = osmTypeToken(input.osmClass, input.osmType);
  const rawTypes = token ? [token] : [];

  if (token && BY_TOKEN[token]) {
    return { category: BY_TOKEN[token], rawTypes, confident: true };
  }
  if (input.osmClass && BY_CLASS[input.osmClass]) {
    return { category: BY_CLASS[input.osmClass], rawTypes, confident: true };
  }

  const hint = input.hint ?? "";
  for (const [re, cat] of NAME_HINTS) {
    if (re.test(hint)) return { category: cat, rawTypes, confident: false };
  }

  return { category: "other", rawTypes, confident: false };
}
