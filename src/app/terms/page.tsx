import type { Metadata } from "next";
import { LegalPage, Section } from "@/components/legal-page";
import { SITE_CONTACT_EMAIL, SITE_NAME } from "@/lib/site";

export const metadata: Metadata = { title: "服務條款" };

export default function TermsPage() {
  return (
    <LegalPage title="服務條款">
      <p>歡迎使用 {SITE_NAME}（以下稱「本服務」）。登入或使用本服務，即表示你同意以下條款。</p>

      <Section title="1. 服務內容">
        <p>本服務提供旅遊行程規劃、自動編排、群組共同編輯、地圖、口袋名單與費用分帳等功能，目前免費提供。我們可能隨時調整、新增或停止部分功能。</p>
      </Section>

      <Section title="2. 帳號">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>請使用你本人可控制的 Google 帳號或 Email 登入，並妥善保管。</li>
          <li>你對自己帳號下的所有操作負責；發現帳號遭他人使用，請盡快通知我們。</li>
        </ul>
      </Section>

      <Section title="3. 你的內容">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>你建立的行程、口袋名單等內容仍屬於你；你授權本服務為了提供功能而儲存、處理與顯示給你所屬群組的成員。</li>
          <li>請勿上傳違法、侵權、騷擾他人或含有惡意程式的內容。</li>
        </ul>
      </Section>

      <Section title="4. 資訊的準確性">
        <p>
          自動編排、店家推薦、營業時間、移動時間、航班與照片等資訊，來自第三方公開資料（例如 OpenStreetMap、Wikivoyage、OpenRouteService）或推估，<strong>可能不完整或與實際情況不同</strong>。出發前請自行確認營業時間、交通、簽證與入境規定等重要資訊；本服務不保證其正確性。
        </p>
      </Section>

      <Section title="5. 禁止行為">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>以自動化程式大量存取、爬取或干擾本服務運作。</li>
          <li>嘗試存取不屬於你或你所屬群組的資料。</li>
          <li>利用本服務從事任何違法行為。</li>
        </ul>
        <p>違反者，我們得暫停或終止其帳號。</p>
      </Section>

      <Section title="6. 免責與責任限制">
        <p>本服務以「現況」提供，不保證不中斷或完全無錯誤。在法律允許的範圍內，對於因使用或無法使用本服務所生的損失（包含行程安排、訂位、交通等），本服務不負賠償責任。</p>
      </Section>

      <Section title="7. 條款變更與準據法">
        <p>條款如有更新，會修改本頁的「最後更新」日期；更新後繼續使用即視為同意。本條款以中華民國法律為準據法。</p>
      </Section>

      <Section title="8. 聯絡我們">
        <p>對本條款有任何疑問，請寫信到 <strong>{SITE_CONTACT_EMAIL}</strong>。</p>
      </Section>
    </LegalPage>
  );
}
