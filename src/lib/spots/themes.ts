/**
 * 主題景點分類：對應「旅遊 app 模板」中間那排主題圖示。
 * 每個主題帶一組 Overpass 過濾式（不含 bbox，查詢時再補），
 * 用來從 OpenStreetMap 抓當地該主題的景點。全程免金鑰。
 */

export type SpotThemeKey =
  | "history"
  | "nature"
  | "themepark"
  | "onsen"
  | "museum"
  | "arts"
  | "zoo"
  | "amusement"
  | "shopping"
  | "photo";

export type SpotTheme = {
  key: SpotThemeKey;
  label: string;
  emoji: string;
  /** Overpass QL 元素過濾式（前綴 nwr、不含 bbox 與結尾分號） */
  filters: string[];
};

export const SPOT_THEMES: SpotTheme[] = [
  {
    key: "history",
    label: "文化古蹟",
    emoji: "🏯",
    filters: [
      'nwr["historic"]["name"]',
      'nwr["heritage"]["name"]',
      'nwr["tourism"="attraction"]["historic"]["name"]',
    ],
  },
  {
    key: "nature",
    label: "自然風光",
    emoji: "⛰️",
    filters: [
      'nwr["tourism"="viewpoint"]["name"]',
      'nwr["natural"~"peak|volcano|bay|cape|beach|waterfall|glacier"]["name"]',
      'nwr["leisure"="nature_reserve"]["name"]',
      'nwr["boundary"="national_park"]["name"]',
    ],
  },
  {
    key: "themepark",
    label: "主題樂園",
    emoji: "🎡",
    filters: [
      'nwr["tourism"="theme_park"]["name"]',
      'nwr["leisure"="water_park"]["name"]',
      'nwr["attraction"="amusement_ride"]["name"]',
    ],
  },
  {
    key: "onsen",
    label: "溫泉養生",
    emoji: "♨️",
    filters: [
      'nwr["natural"="hot_spring"]["name"]',
      'nwr["amenity"="public_bath"]["name"]',
      'nwr["leisure"="spa"]["name"]',
      'nwr["bath:type"="onsen"]["name"]',
    ],
  },
  {
    key: "museum",
    label: "展館展覽",
    emoji: "🖼️",
    filters: [
      'nwr["tourism"="museum"]["name"]',
      'nwr["tourism"="gallery"]["name"]',
      'nwr["amenity"="exhibition_centre"]["name"]',
    ],
  },
  {
    key: "arts",
    label: "文藝演出",
    emoji: "🎭",
    filters: [
      'nwr["amenity"="theatre"]["name"]',
      'nwr["amenity"="arts_centre"]["name"]',
      'nwr["amenity"="concert_hall"]["name"]',
    ],
  },
  {
    key: "zoo",
    label: "動物園",
    emoji: "🦁",
    filters: [
      'nwr["tourism"="zoo"]["name"]',
      'nwr["tourism"="aquarium"]["name"]',
      'nwr["amenity"="animal_boarding"]["name"]',
    ],
  },
  {
    key: "amusement",
    label: "遊樂場",
    emoji: "🎠",
    filters: [
      'nwr["leisure"="water_park"]["name"]',
      'nwr["leisure"="amusement_arcade"]["name"]',
      'nwr["attraction"~"big_wheel|roller_coaster|water_slide|carousel|maze"]["name"]',
    ],
  },
  {
    key: "shopping",
    label: "購物美食",
    emoji: "🛍️",
    filters: [
      'nwr["shop"="mall"]["name"]',
      'nwr["amenity"="marketplace"]["name"]',
      'nwr["tourism"="attraction"]["shop"]["name"]',
    ],
  },
  {
    key: "photo",
    label: "打卡熱點",
    emoji: "📸",
    filters: [
      'nwr["tourism"="viewpoint"]["name"]',
      'nwr["tourism"="artwork"]["name"]',
      'nwr["man_made"="tower"]["tourism"="attraction"]["name"]',
    ],
  },
];

export function getTheme(key: string): SpotTheme | undefined {
  return SPOT_THEMES.find((t) => t.key === key);
}
