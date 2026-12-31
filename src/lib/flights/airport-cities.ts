/**
 * 常見轉機機場 → 城市（轉機城市小旅行用）。
 * city = 查候選店 / 地理編碼用的城市名；airport = 行程項目上顯示的機場名。
 * 不在表上的機場就不排小旅行，維持原本的「轉機停留」區塊。
 */

export type AirportCity = { city: string; airport: string };

const AIRPORT_CITIES: Record<string, AirportCity> = {
  // 東南亞
  SIN: { city: "新加坡", airport: "樟宜機場" },
  BKK: { city: "曼谷", airport: "蘇凡納布機場" },
  DMK: { city: "曼谷", airport: "廊曼機場" },
  KUL: { city: "吉隆坡", airport: "吉隆坡國際機場" },
  MNL: { city: "馬尼拉", airport: "尼諾伊艾奎諾機場" },
  SGN: { city: "胡志明市", airport: "新山一機場" },
  HAN: { city: "河內", airport: "內排機場" },
  CGK: { city: "雅加達", airport: "蘇加諾-哈達機場" },
  // 東亞
  HKG: { city: "香港", airport: "香港國際機場" },
  MFM: { city: "澳門", airport: "澳門國際機場" },
  TPE: { city: "台北", airport: "桃園機場" },
  TSA: { city: "台北", airport: "松山機場" },
  ICN: { city: "首爾", airport: "仁川機場" },
  GMP: { city: "首爾", airport: "金浦機場" },
  NRT: { city: "東京", airport: "成田機場" },
  HND: { city: "東京", airport: "羽田機場" },
  KIX: { city: "大阪", airport: "關西機場" },
  PVG: { city: "上海", airport: "浦東機場" },
  PEK: { city: "北京", airport: "首都機場" },
  CAN: { city: "廣州", airport: "白雲機場" },
  // 中東
  DOH: { city: "杜哈", airport: "哈馬德機場" },
  DXB: { city: "杜拜", airport: "杜拜國際機場" },
  AUH: { city: "阿布達比", airport: "阿布達比機場" },
  IST: { city: "伊斯坦堡", airport: "伊斯坦堡機場" },
  // 歐洲
  FRA: { city: "法蘭克福", airport: "法蘭克福機場" },
  MUC: { city: "慕尼黑", airport: "慕尼黑機場" },
  AMS: { city: "阿姆斯特丹", airport: "史基浦機場" },
  CDG: { city: "巴黎", airport: "戴高樂機場" },
  LHR: { city: "倫敦", airport: "希斯洛機場" },
  HEL: { city: "赫爾辛基", airport: "萬塔機場" },
  ZRH: { city: "蘇黎世", airport: "蘇黎世機場" },
  VIE: { city: "維也納", airport: "維也納機場" },
};

/** 從機場欄位（可能是「SIN」「SIN 樟宜」「新加坡 SIN」）取出 IATA 代碼 */
export function iataOf(label?: string | null): string | null {
  const m = (label ?? "").toUpperCase().match(/(?:^|[^A-Z])([A-Z]{3})(?![A-Z])/);
  return m ? m[1] : null;
}

export function airportCity(label?: string | null): (AirportCity & { iata: string }) | null {
  const iata = iataOf(label);
  const hit = iata ? AIRPORT_CITIES[iata] : undefined;
  return iata && hit ? { iata, ...hit } : null;
}
