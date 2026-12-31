import type { Metadata } from "next";
import { LegalPage, Section } from "@/components/legal-page";
import { SITE_CONTACT_EMAIL, SITE_NAME } from "@/lib/site";

export const metadata: Metadata = { title: "隱私權政策" };

export default function PrivacyPage() {
  return (
    <LegalPage title="隱私權政策" updatedAt="2026-12-31">
      <p>
        {SITE_NAME}（以下稱「本服務」）重視你的隱私。這份政策說明我們蒐集哪些資料、怎麼使用、會交給哪些第三方服務處理，以及你可以怎麼管理自己的資料。
      </p>

      <Section title="1. 我們蒐集的資料">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>帳號資料</strong>：你用 Google 或 Email 登入時，我們會取得並保存你的 Email、名稱與大頭貼網址，用來建立帳號、辨識你的身分，以及讓同群組的成員知道是誰。
          </li>
          <li>
            <strong>你建立的內容</strong>：群組、行程、行程項目、航班與住宿資訊、費用分帳、口袋名單（含備註、評分、清單）等。同群組的人看得到你在行程裡填的日期與抵達、離開時間；你的航班內容只有你自己看得到。
          </li>
          <li>
            <strong>技術資料</strong>：維持登入狀態所需的 Cookie；主題（深色 / 淺色）等偏好會存在你自己的瀏覽器。
          </li>
        </ul>
        <p>我們不蒐集你的密碼（Google 登入由 Google 處理），也不追蹤你在其他網站的活動。</p>
      </Section>

      <Section title="2. Google 使用者資料">
        <p>
          使用 Google 登入時，本服務只要求最基本的權限（openid、Email、基本個人資料）。這些資料只用來登入與顯示你的名稱 / 大頭貼，<strong>不會用於廣告、不會出售、也不會提供給與提供本服務無關的第三方</strong>。本服務使用 Google API 取得的資料，會遵守 Google API 服務使用者資料政策（含「有限使用」規定）。
        </p>
      </Section>

      <Section title="3. 資料的用途">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>提供行程規劃、自動編排、群組共同編輯、地圖與費用分帳等功能。</li>
          <li>讓同一群組的成員看到共用的行程與費用；自動編排時會參考群組成員的口袋名單（店名、分類、座標等），但<strong>你的私人備註與個人評分不會給其他人看</strong>。</li>
          <li>維護服務安全、排除問題。</li>
        </ul>
      </Section>

      <Section title="4. 第三方服務">
        <p>為了提供功能，本服務會使用下列服務。傳給地圖 / 旅遊資料服務的內容，只有查詢需要的資訊（例如目的地、地址、店名、座標、航班號碼），<strong>不包含你的姓名或 Email</strong>。</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Supabase：帳號登入與資料儲存。</li>
          <li>Google：Google 登入；你貼上的 Google Maps 連結 / 分享清單會被讀取以匯入地點。</li>
          <li>網站主機服務（例如 Vercel）：網站運行。</li>
          <li>OpenStreetMap（Nominatim、Overpass、地圖圖磚）、OpenRouteService、Wikivoyage：地址定位、店家與景點候選、路線與移動時間。</li>
          <li>日本國土地理院、zipcloud：查詢日本地址的位置（只送出地址與郵遞區號）。</li>
          <li>Transitous：地點搜尋與兩地之間的大眾運輸班次（<a href="https://transitous.org/sources/" target="_blank" rel="noopener noreferrer">資料來源</a>），只送出你輸入的地點名稱、起訖點座標與時間，不含帳號資料。</li>
          <li>Cloudflare Turnstile：Email 登入 / 註冊時判斷是不是機器人。</li>
          <li>Pexels：目的地照片。</li>
          <li>TDX 運輸資料流通服務、AeroDataBox：航班資訊查詢。</li>
        </ul>
        <p>點擊網站上的外部連結（例如 Google Maps 路線、Instagram 搜尋）後，會適用該網站自己的隱私權政策。</p>
      </Section>

      <Section title="5. 資料保存與刪除">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>你可以隨時在網站上編輯或刪除自己的行程、行程項目、口袋名單與清單。</li>
          <li>想刪除整個帳號與所有相關資料，請寫信到 <strong>{SITE_CONTACT_EMAIL}</strong>，我們會在確認身分後處理。</li>
          <li>為了加快查詢速度，公開的地圖 / 旅遊資料查詢結果（不含個人資料）會暫存一段時間後自動清除。</li>
        </ul>
      </Section>

      <Section title="6. 資料安全">
        <p>資料透過加密連線（HTTPS）傳輸，並以資料庫權限控管（Row Level Security）確保你只能存取自己與所屬群組的資料。</p>
      </Section>

      <Section title="7. 兒童">
        <p>本服務不針對 13 歲以下兒童設計，也不會刻意蒐集兒童的個人資料。</p>
      </Section>

      <Section title="8. 政策變更">
        <p>這份政策如有更新，會修改本頁的「最後更新」日期；重大變更會在網站上另行告知。</p>
      </Section>
    </LegalPage>
  );
}
