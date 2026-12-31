# SHIT! 旅遊行程共同規劃器

**S**haring **H**appy **I**nteractive **T**rip! 跟朋友一起排行程、看路線、分帳的網站。

網站：https://shit-planner.vercel.app

## 功能

- **一鍵排行程**：依目的地、天數、航班時間，排出每天的正餐、點心與景點
- **共同編輯**：群組成員可以拖曳、增刪、修改行程，後面的時間自動順延
- **各自的日期與航班**：每個人填自己的，整趟自動涵蓋所有人，每天看得出誰在場
- **多地點行程**：一趟旅行跨多個城市或國家
- **路線規劃**：任兩地之間比較大眾運輸、步行、開車，可選出發或抵達時間
- **口袋名單**：匯入 Google Maps 清單，排行程時優先使用
- **分帳**：記錄支出，算出誰該給誰多少錢
- **分享**：產生唯讀連結給沒有帳號的朋友看

## 使用技術

Next.js、TypeScript、Tailwind CSS、Supabase（登入、PostgreSQL、RLS）、Leaflet

## 在自己的電腦執行

1. 安裝套件：`npm install`
2. 建立 Supabase 專案，依編號順序在 SQL Editor 執行 `supabase/migrations/` 的檔案
3. 複製 `.env.local.example` 成 `.env.local`，填入自己的設定
4. 啟動：`npm run dev`，開啟 http://localhost:3000

大眾運輸班次預設關閉，設定 `TRANSITOUS_ENABLED=1` 才會啟用。使用前請先閱讀 [Transitous 使用規定](https://transitous.org/api/)。

## 資料來源

- 地圖與地點：[OpenStreetMap](https://www.openstreetmap.org/copyright) 貢獻者（ODbL）
- 日本地址定位：[國土地理院](https://www.gsi.go.jp/)、[zipcloud](https://zipcloud.ibsnet.co.jp/)
- 旅遊推薦：[Wikivoyage](https://www.wikivoyage.org/)（CC BY-SA）
- 大眾運輸班次：[Transitous](https://transitous.org/sources/)
- 道路路線：[OpenRouteService](https://openrouteservice.org/)

## 回報問題

一般問題請開 Issue。資安問題請不要公開張貼，請用網站[隱私權頁](https://shit-planner.vercel.app/privacy)上的聯絡信箱回報。

## 授權

程式碼採用 [MIT License](LICENSE)。第三方資料依各來源的授權條款。
