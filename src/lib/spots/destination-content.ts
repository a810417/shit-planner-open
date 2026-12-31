/**
 * 探索首頁的目的地內容庫（單一資料來源）。
 * - 精選文案（docs/punchline.txt）驅動的精選輪播 = 主要內容
 * - 近三個月熱門（維基百科瀏覽量排序）= 使用者主動切換才看
 * 兩種模式共用同一份目的地資料，只是取用方式不同：
 *   - 精選文案模式：直接照 PUNCHLINE_SLIDES 的順序播，每張都帶原文文案
 *   - 熱門模式：用 wiki 欄位排熱門榜，headline 優先用該地已有的文案，
 *     沒有文案的目的地才用 tagline（候補一句話），兩者都沒有才顯示地名
 */

export type DestinationContent = {
  key: string;
  country: string;
  city: string;
  /** 顯示用："日本 / 大阪" */
  label: string;
  /** 沒有專屬文案時的候補一句話（找靈感模式與熱門模式都可能用到） */
  tagline: string;
  /** 一段簡短介紹（取代舊的「依維基百科…」說明文字），簡短不囉唆 */
  intro: string;
  /** 1–3 個著名景點或知名活動關鍵字（熱門模式不用，找靈感模式的角標用） */
  landmarks: string[];
  /** 找代表圖用的搜尋字（Pexels），特意帶地標/晴天等關鍵字讓圖片更鮮明有代表性 */
  photoQuery: string;
  /** 近三個月熱門排序用（Wikimedia Pageviews，需 en.wikipedia 條目標題） */
  wiki: { title: string; lang: "en" };
};

function e(
  key: string,
  country: string,
  city: string,
  tagline: string,
  intro: string,
  landmarks: string[],
  photoQuery: string,
  wikiTitle: string,
): DestinationContent {
  return {
    key,
    country,
    city,
    label: `${country} / ${city}`,
    tagline,
    intro,
    landmarks,
    photoQuery,
    wiki: { title: wikiTitle, lang: "en" },
  };
}

/** 精選候選池：想調整內容改這裡即可。 */
export const DESTINATIONS: Record<string, DestinationContent> = Object.fromEntries(
  [
    e("tokyo", "日本", "東京", "傳統與潮流並存的日本第一大城。", "傳統與潮流並存的日本第一大城。", ["澀谷", "新宿", "六本木"], "Tokyo Shibuya crossing daytime colorful", "Tokyo"),
    e("osaka", "日本", "大阪", "生活有時會踢到鐵板 有時候是大阪", "熱情直率、美食滿街的關西門戶。", ["大阪城", "道頓堀", "心齋橋"], "Osaka Castle blue sky cherry blossom", "Osaka"),
    e("fukuoka", "日本", "福岡", "沒吃到明太子，別說你來過福岡", "九州玄關，屋台美食的故鄉。", [], "Fukuoka Japan tower daytime blue sky", "Fukuoka"),
    e("kyoto", "日本", "京都", "京都巷弄裡，藏著最慢的時光", "千年古都，寺廟與楓紅交織。", [], "Kyoto Fushimi Inari red torii gates daytime", "Kyoto"),
    e("sapporo", "日本", "札幌", "雪落札幌，浪漫剛好及時", "北國雪都，啤酒與海鮮的天堂。", [], "Sapporo Japan clock tower blue sky", "Sapporo"),
    e("okinawa", "日本", "沖繩", "上班沒精神，下班去沖繩", "南國島嶼，陽光沙灘的度假天堂。", ["美麗海水族館", "首里城", "國際通"], "Okinawa Japan beach turquoise blue sky", "Okinawa Prefecture"),
    e("hokkaido", "日本", "北海道", "別怪我什麼都不知道，因為我人在北海道", "日本最北大島，四季景色分明。", ["富良野花海", "小樽運河"], "Hokkaido Japan lavender field purple colorful", "Hokkaido"),
    e("seoul", "韓國", "首爾", "柳暗花明又一村，首爾最愛是新村", "傳統韓屋與潮流時尚交錯的首都。", ["明洞", "弘大", "新村"], "Seoul palace hanbok colorful daytime", "Seoul"),
    e("busan", "韓國", "釜山", "曖昧對象像冰山，漂亮歐膩在釜山", "韓國第一大港，山海交織的港都。", ["甘川洞文化村", "海雲台", "札嘎其市場"], "Busan Gamcheon culture village colorful houses", "Busan"),
    e("jeju", "韓國", "濟州島", "如果被現實絆倒 那就去一趟濟州島", "韓國第一大島，火山地形與海景。", ["城山日出峰", "涉地可支", "漢拿山"], "Jeju Island South Korea coast blue sky", "Jeju Island"),
    e("incheon", "韓國", "仁川", "青春沒有售價 仁川第一航廈", "韓國門戶城市，機場與海港重鎮。", ["仁川機場", "松島中央公園"], "Incheon South Korea bridge blue sky", "Incheon"),
    e("taipei", "台灣", "台北", "深夜的台北，永遠有宵夜等你", "小吃與夜市，台灣最熱鬧的首都。", [], "Taipei 101 skyline blue sky daytime", "Taipei"),
    e("tainan", "台灣", "台南", "台南甜一點，人生才夠味", "台灣最古老的城市，古蹟與美食滿滿。", [], "Tainan Taiwan temple colorful daytime", "Tainan"),
    e("hongkong", "香港", "香港", "維港夜景，一次看懂香港的浪漫", "東方之珠，維港夜景舉世聞名。", [], "Hong Kong Victoria harbour skyline neon night", "Hong Kong"),
    e("bangkok", "泰國", "曼谷", "人生不會一直在低谷，有時候會在曼谷", "泰國首都，寺廟與夜市交織的不夜城。", ["大皇宮", "考山路", "水上市場"], "Bangkok Grand Palace golden temple blue sky", "Bangkok"),
    e("chiangmai", "泰國", "清邁", "躲不了漸漸年邁，你可以躲去清邁", "泰北古城，寺廟與慢活步調。", ["古城寺廟", "大象保護區", "週日夜市"], "Chiang Mai temple golden colorful daytime", "Chiang Mai"),
    e("danang", "越南", "峴港", "生活再讓我為難，我就立馬去越南", "越南中部海濱城市，金橋聞名世界。", ["金橋", "美溪海灘", "大理石山"], "Da Nang Golden Bridge hands Vietnam colorful", "Da Nang"),
    e("hanoi", "越南", "河內", "就算人生有點白費，至少還能飛趟河內", "越南首都，法式建築與古街交織。", ["還劍湖", "三十六古街"], "Hanoi Vietnam lake bridge colorful daytime", "Hanoi"),
    e("singapore", "新加坡", "新加坡", "人生不會一直是下坡 有時會是新加坡", "花園城市，多元文化的亞洲金融中心。", ["濱海灣金沙", "聖淘沙", "魚尾獅"], "Singapore Marina Bay Sands Gardens blue sky", "Singapore"),
    e("kualalumpur", "馬來西亞", "吉隆坡", "雙峰塔下，熱帶的城市心跳", "雙子星塔下的馬來西亞繁華首都。", [], "Kuala Lumpur Petronas Towers blue sky", "Kuala Lumpur"),
    e("bali", "印尼", "峇里島", "從來不怕被打倒，因為我在峇里島", "印尼度假天堂，梯田與海灘並存。", ["烏布梯田", "海神廟", "金巴蘭海灘"], "Bali temple ocean cliff blue sky colorful", "Bali"),
    e("cebu", "菲律賓", "宿霧", "跳進宿霧的海，忘記所有煩惱", "菲律賓島嶼度假勝地，潛水天堂。", [], "Cebu Philippines beach turquoise blue sky", "Cebu City"),
    e("maldives", "馬爾地夫", "馬爾地夫", "上班馬馬虎虎，下班馬爾地夫", "印度洋上的珊瑚島國，蜜月首選。", ["水上屋", "珊瑚礁浮潛"], "Maldives overwater bungalow turquoise blue sky", "Maldives"),
    e("melbourne", "澳洲", "墨爾本", "一天四季，這就是墨爾本的個性", "澳洲文化之都，咖啡與藝術之城。", [], "Melbourne colorful street art laneway daytime", "Melbourne"),
    e("sydney", "澳洲", "雪梨", "歌劇院前，許自己一個假期", "澳洲第一大城，港灣與歌劇院地標。", [], "Sydney Opera House Harbour Bridge blue sky", "Sydney"),
    e("queenstown", "紐西蘭", "皇后鎮", "極限運動之都，膽子留在皇后鎮", "紐西蘭極限運動之都，山湖美景環繞。", [], "Queenstown New Zealand mountain lake blue sky", "Queenstown, New Zealand"),
    e("london", "英國", "倫敦", "大笨鐘敲響時，故事正要開始", "英國首都，歷史地標與時尚並存。", [], "London Big Ben Tower Bridge blue sky daytime", "London"),
    e("paris", "法國", "巴黎", "鐵塔燈亮，浪漫準時上演", "浪漫之都，鐵塔與藝術的代名詞。", [], "Paris Eiffel Tower blue sky daytime", "Paris"),
    e("rome", "義大利", "羅馬", "我不在意你了，我在義大利", "永恆之城，古蹟遍布的義大利首都。", ["競技場", "許願池", "梵蒂岡"], "Rome Colosseum blue sky daytime", "Rome"),
    e("venice", "義大利", "威尼斯", "鼻塞鼻水用斯斯，心情不好威尼斯", "水都威尼斯，運河與貢多拉的浪漫。", ["聖馬可廣場", "貢多拉", "里阿爾托橋"], "Venice Italy canal gondola colorful daytime", "Venice"),
    e("barcelona", "西班牙", "巴塞隆納", "高第的城市，處處是驚喜", "高第建築遍布的西班牙藝術之城。", [], "Barcelona Sagrada Familia blue sky colorful", "Barcelona"),
    e("amsterdam", "荷蘭", "阿姆斯特丹", "運河邊騎車，慢慢愛上這城市", "運河交錯的荷蘭首都，自由氣息濃厚。", [], "Amsterdam canal houses tulips colorful daytime", "Amsterdam"),
    e("newyork", "美國", "紐約", "這座城市，從不打烊", "世界之都，永不停歇的繁華都市。", [], "New York City Manhattan skyline blue sky daytime", "New York City"),
    e("vancouver", "加拿大", "溫哥華", "山海之間，呼吸都是風景", "山海環繞，加拿大最宜居城市。", [], "Vancouver skyline mountains blue sky daytime", "Vancouver"),
    e("macau", "澳門", "澳門", "上帝關了我一扇門，開啟我下一趟澳門", "中西合璧，博彩與世遺古蹟並存。", ["大三巴牌坊", "威尼斯人度假村"], "Macau Ruins of St Paul facade daytime", "Macau"),
  ].map((d) => [d.key, d]),
);

/**
 * 文案裡用來認出目的地的關鍵字。primary（城市 / 地標）優先於 secondary（國家、貨幣這種比較廣的字），
 * 例：「日本大阪」會認成大阪，而不是被「日本」拉去東京。城市名本身一定算 primary，不用重寫。
 * 新增目的地或文案時，只要這裡跟 DESTINATIONS 有對上即可，文案本身寫在 docs/punchline.txt。
 */
export const DESTINATION_ALIASES: Record<
  string,
  { primary?: string[]; secondary?: string[] }
> = {
  tokyo: { secondary: ["日本", "日幣"] },
  osaka: { primary: ["心齋橋", "道頓堀"] },
  seoul: { primary: ["新村", "弘大", "明洞"], secondary: ["韓國"] },
  jeju: { primary: ["濟州"] },
  taipei: { primary: ["臺北"] },
  tainan: { primary: ["臺南"] },
  danang: { secondary: ["越南"] },
  bali: { primary: ["巴里島"] },
  rome: { secondary: ["義大利"] },
  bangkok: { secondary: ["泰國"] },
};

export type PunchlineSlide = { text: string; destinationKey: string };

/** 這句文案講的是哪個目的地（找不到回 null，例如只跟機場有關的句子） */
export function matchDestinationKey(text: string): string | null {
  const lower = text.toLowerCase();
  const hit = (words: [string, string][]) => {
    let best: { key: string; len: number } | null = null;
    for (const [key, w] of words) {
      if (w && lower.includes(w.toLowerCase()) && (!best || w.length > best.len)) {
        best = { key, len: w.length };
      }
    }
    return best?.key ?? null;
  };
  const primary: [string, string][] = [];
  const secondary: [string, string][] = [];
  for (const d of Object.values(DESTINATIONS)) {
    primary.push([d.key, d.city]);
    // 英文城市名（行程目的地打「Chiang Mai」也認得）；「Okinawa Prefecture」這種取第一段
    primary.push([d.key, d.wiki.title.split(/[,(]| Prefecture| City$/)[0].trim()]);
    for (const w of DESTINATION_ALIASES[d.key]?.primary ?? []) primary.push([d.key, w]);
    for (const w of DESTINATION_ALIASES[d.key]?.secondary ?? []) secondary.push([d.key, w]);
  }
  return hit(primary) ?? hit(secondary);
}

/**
 * 把文案排成輪播順序：同一個目的地（照片一樣）的兩句不要相鄰，包含首尾相接。
 * 盡量維持檔案裡的原始順序，只在會撞到時把句子往後挪。
 */
export function spreadSlides(slides: PunchlineSlide[]): PunchlineSlide[] {
  const pending = [...slides];
  const out: PunchlineSlide[] = [];
  while (pending.length > 0) {
    const prev = out[out.length - 1]?.destinationKey;
    let i = pending.findIndex((s) => s.destinationKey !== prev);
    if (i === -1) i = 0; // 只剩同一個目的地了，沒辦法
    out.push(pending.splice(i, 1)[0]);
  }
  // 首尾相接：最後一句跟第一句同目的地的話，找一個中間位置換過去
  const n = out.length;
  if (n > 2 && out[n - 1].destinationKey === out[0].destinationKey) {
    for (let j = 1; j < n - 1; j++) {
      const a = out[j - 1].destinationKey;
      const b = out[j].destinationKey;
      const last = out[n - 1].destinationKey;
      if (a !== last && b !== last) {
        const [moved] = out.splice(n - 1, 1);
        out.splice(j, 0, moved);
        break;
      }
    }
  }
  return out;
}

/** 把文案檔的純文字解析成輪播用的 slides（純函式；空行、對不到目的地的句子略過） */
export function parsePunchlines(raw: string): {
  slides: PunchlineSlide[];
  unmatched: string[];
} {
  const slides: PunchlineSlide[] = [];
  const unmatched: string[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const key = matchDestinationKey(text);
    if (key) slides.push({ text, destinationKey: key });
    else unmatched.push(text);
  }
  return { slides: spreadSlides(slides), unmatched };
}

/** 熱門模式用：headline 優先用這個目的地的文案（第一句），沒有才用候補一句話 / 地名 */
export function headlineFor(key: string, slides: PunchlineSlide[]): string {
  const p = slides.find((s) => s.destinationKey === key);
  if (p) return p.text;
  const d = DESTINATIONS[key];
  return d?.tagline || d?.label || key;
}
