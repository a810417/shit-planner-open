/**
 * 探索首頁的「主題熱門」候選池：每個主題一份全球知名景點清單，
 * 每次用 Wikimedia Pageviews 近 90 天瀏覽數排序、取前 N。免金鑰，快取 12h。
 * 這是「不綁目的地」的版本；行程頁那份綁目的地、走即時 OSM 查詢（src/lib/spots/overpass.ts）。
 */

import type { SpotThemeKey } from "@/lib/spots/themes";
import { fetchPageviews, rankByPageviews, type WikiRef } from "./pageviews";

export type TrendingThemeSpot = {
  /** 顯示名稱（中文） */
  name: string;
  /** 所在地（中文，例：日本・箱根） */
  area: string;
  wiki: WikiRef;
};

function s(name: string, area: string, enTitle: string): TrendingThemeSpot {
  return { name, area, wiki: { title: enTitle, lang: "en" } };
}

const POOLS: Record<SpotThemeKey, TrendingThemeSpot[]> = {
  history: [
    s("長城", "中國・北京", "Great Wall of China"),
    s("吳哥窟", "柬埔寨・暹粒", "Angkor Wat"),
    s("羅馬競技場", "義大利・羅馬", "Colosseum"),
    s("秦始皇兵馬俑", "中國・西安", "Terracotta Army"),
    s("馬丘比丘", "秘魯・庫斯科", "Machu Picchu"),
    s("泰姬瑪哈陵", "印度・阿格拉", "Taj Mahal"),
    s("雅典衛城", "希臘・雅典", "Acropolis of Athens"),
    s("佩特拉古城", "約旦", "Petra"),
    s("吉薩金字塔", "埃及・開羅", "Giza pyramid complex"),
    s("清水寺", "日本・京都", "Kiyomizu-dera"),
    s("景福宮", "韓國・首爾", "Gyeongbokgung"),
    s("姬路城", "日本・姬路", "Himeji Castle"),
  ],
  nature: [
    s("富士山", "日本・靜岡／山梨", "Mount Fuji"),
    s("大峽谷", "美國・亞利桑那", "Grand Canyon"),
    s("九寨溝", "中國・四川", "Jiuzhaigou"),
    s("米爾福德峽灣", "紐西蘭・峽灣國家公園", "Milford Sound"),
    s("黃石國家公園", "美國・懷俄明", "Yellowstone National Park"),
    s("張家界國家森林公園", "中國・湖南", "Zhangjiajie National Forest Park"),
    s("貝加爾湖", "俄羅斯・西伯利亞", "Lake Baikal"),
    s("太魯閣峽谷", "台灣・花蓮", "Taroko National Park"),
    s("玉山", "台灣・南投", "Yushan"),
    s("挪威縮影峽灣", "挪威", "Geirangerfjord"),
    s("冰島黃金圈", "冰島", "Golden Circle (Iceland)"),
    s("莫雷諾冰川", "阿根廷・巴塔哥尼亞", "Perito Moreno Glacier"),
  ],
  themepark: [
    s("東京迪士尼樂園", "日本・浦安", "Tokyo Disneyland"),
    s("東京迪士尼海洋", "日本・浦安", "Tokyo DisneySea"),
    s("日本環球影城", "日本・大阪", "Universal Studios Japan"),
    s("上海迪士尼樂園", "中國・上海", "Shanghai Disneyland"),
    s("香港迪士尼樂園", "香港・大嶼山", "Hong Kong Disneyland"),
    s("愛寶樂園", "韓國・龍仁", "Everland"),
    s("樂天世界", "韓國・首爾", "Lotte World"),
    s("華特迪士尼世界", "美國・奧蘭多", "Walt Disney World"),
    s("加州迪士尼樂園", "美國・安納翰", "Disneyland"),
    s("富士急樂園", "日本・富士吉田", "Fuji-Q Highland"),
    s("歐洲主題樂園", "德國・魯斯特", "Europa-Park"),
    s("長隆歡樂世界", "中國・廣州", "Chimelong Paradise"),
  ],
  onsen: [
    s("箱根溫泉", "日本・神奈川", "Hakone"),
    s("草津溫泉", "日本・群馬", "Kusatsu, Gunma"),
    s("別府溫泉", "日本・大分", "Beppu"),
    s("由布院溫泉", "日本・大分", "Yufuin"),
    s("登別溫泉", "日本・北海道", "Noboribetsu"),
    s("熱海溫泉", "日本・靜岡", "Atami, Shizuoka"),
    s("北投溫泉", "台灣・台北", "Beitou District"),
    s("礁溪溫泉", "台灣・宜蘭", "Jiaoxi, Yilan"),
    s("藍湖溫泉", "冰島・格林達維克", "Blue Lagoon (geothermal spa)"),
    s("棉堡", "土耳其・代尼茲利", "Pamukkale"),
    s("死海", "約旦／以色列", "Dead Sea"),
    s("布達佩斯塞切尼溫泉", "匈牙利・布達佩斯", "Széchenyi thermal bath"),
  ],
  museum: [
    s("羅浮宮", "法國・巴黎", "Louvre"),
    s("大英博物館", "英國・倫敦", "British Museum"),
    s("大都會藝術博物館", "美國・紐約", "Metropolitan Museum of Art"),
    s("梵蒂岡博物館", "梵蒂岡", "Vatican Museums"),
    s("奧賽美術館", "法國・巴黎", "Musée d'Orsay"),
    s("國立故宮博物院", "台灣・台北", "National Palace Museum"),
    s("東京國立博物館", "日本・東京", "Tokyo National Museum"),
    s("隱士廬博物館", "俄羅斯・聖彼得堡", "Hermitage Museum"),
    s("普拉多博物館", "西班牙・馬德里", "Museo del Prado"),
    s("teamLab Planets", "日本・東京", "teamLab"),
    s("古根漢美術館", "西班牙・畢爾包", "Guggenheim Museum Bilbao"),
    s("故宮博物院", "中國・北京", "Palace Museum"),
  ],
  arts: [
    s("雪梨歌劇院", "澳洲・雪梨", "Sydney Opera House"),
    s("百老匯", "美國・紐約", "Broadway theatre"),
    s("倫敦西區劇院", "英國・倫敦", "West End theatre"),
    s("維也納國家歌劇院", "奧地利・維也納", "Vienna State Opera"),
    s("史卡拉大劇院", "義大利・米蘭", "La Scala"),
    s("巴黎歌劇院", "法國・巴黎", "Palais Garnier"),
    s("寶塚歌劇團", "日本・寶塚", "Takarazuka Revue"),
    s("紅磨坊", "法國・巴黎", "Moulin Rouge"),
    s("林肯中心", "美國・紐約", "Lincoln Center"),
    s("皇家亞伯特音樂廳", "英國・倫敦", "Royal Albert Hall"),
  ],
  zoo: [
    s("新加坡動物園", "新加坡", "Singapore Zoo"),
    s("聖地牙哥動物園", "美國・聖地牙哥", "San Diego Zoo"),
    s("旭山動物園", "日本・旭川", "Asahiyama Zoo"),
    s("上野動物園", "日本・東京", "Ueno Zoo"),
    s("台北市立動物園", "台灣・台北", "Taipei Zoo"),
    s("成都大熊貓繁育研究基地", "中國・成都", "Chengdu Research Base of Giant Panda Breeding"),
    s("沖繩美麗海水族館", "日本・本部町", "Okinawa Churaumi Aquarium"),
    s("大阪海遊館", "日本・大阪", "Osaka Aquarium Kaiyukan"),
    s("柏林動物園", "德國・柏林", "Berlin Zoological Garden"),
    s("聖淘沙 S.E.A. 海洋館", "新加坡・聖淘沙", "S.E.A. Aquarium"),
  ],
  amusement: [
    s("拉斯維加斯 Adventuredome", "美國・拉斯維加斯", "Adventuredome"),
    s("哥本哈根趣伏里公園", "丹麥・哥本哈根", "Tivoli Gardens"),
    s("維也納普拉特摩天輪", "奧地利・維也納", "Wiener Riesenrad"),
    s("倫敦眼", "英國・倫敦", "London Eye"),
    s("新加坡飛行者摩天輪", "新加坡", "Singapore Flyer"),
    s("大阪環球城市漫步", "日本・大阪", "Universal Citywalk Osaka"),
    s("聖淘沙名勝世界", "新加坡・聖淘沙", "Resorts World Sentosa"),
    s("首爾樂天世界塔水族館", "韓國・首爾", "Lotte World Tower"),
    s("香港海洋公園", "香港・黃竹坑", "Ocean Park Hong Kong"),
    s("布萊頓碼頭", "英國・布萊頓", "Brighton Palace Pier"),
  ],
  shopping: [
    s("道頓堀", "日本・大阪", "Dōtonbori"),
    s("錦市場", "日本・京都", "Nishiki Market"),
    s("明洞", "韓國・首爾", "Myeongdong"),
    s("士林夜市", "台灣・台北", "Shilin Night Market"),
    s("洽圖洽週末市集", "泰國・曼谷", "Chatuchak Weekend Market"),
    s("烏節路", "新加坡", "Orchard Road"),
    s("女人街", "香港・旺角", "Tung Choi Street"),
    s("築地場外市場", "日本・東京", "Tsukiji fish market"),
    s("拉斯維加斯大道", "美國・拉斯維加斯", "Las Vegas Strip"),
    s("大巴札", "土耳其・伊斯坦堡", "Grand Bazaar, Istanbul"),
  ],
  photo: [
    s("嵐山竹林小徑", "日本・京都", "Arashiyama"),
    s("伏見稻荷大社千本鳥居", "日本・京都", "Fushimi Inari-taisha"),
    s("聖托里尼伊亞", "希臘・聖托里尼", "Oia, Greece"),
    s("卡布里島藍洞", "義大利・卡布里", "Blue Grotto (Capri)"),
    s("天空之鏡烏尤尼鹽沼", "玻利維亞", "Salar de Uyuni"),
    s("佩姬湖", "加拿大・班夫", "Peyto Lake"),
    s("羊角村", "荷蘭", "Giethoorn"),
    s("彩虹眷村", "台灣・台中", "Rainbow Village (Taichung)"),
    s("杜拜哈里發塔", "阿聯・杜拜", "Burj Khalifa"),
    s("霍比特村", "紐西蘭・馬塔馬塔", "Hobbiton Movie Set"),
  ],
};

const TTL_MS = 12 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; data: TrendingThemeSpot[] }>();

export async function getTrendingThemeSpots(
  themeKey: SpotThemeKey,
  limit = 10,
): Promise<TrendingThemeSpot[]> {
  const pool = POOLS[themeKey] ?? [];
  if (pool.length === 0) return [];

  const hit = cache.get(themeKey);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data.slice(0, limit);

  let ranked = pool;
  try {
    const views = await fetchPageviews(pool.map((p) => p.wiki));
    ranked = rankByPageviews(pool, views);
  } catch {
    ranked = pool;
  }
  cache.set(themeKey, { at: Date.now(), data: ranked });
  return ranked.slice(0, limit);
}
