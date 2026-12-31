import type { Metadata } from "next";
import { Quicksand, Noto_Sans_TC } from "next/font/google";
import "./globals.css";

const quicksand = Quicksand({
  variable: "--font-quicksand",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const notoSansTC = Noto_Sans_TC({
  variable: "--font-noto-tc",
  weight: ["400", "500", "700", "900"],
  preload: false,
});

export const metadata: Metadata = {
  title: {
    default: "SHIT!",
    template: "%s — SHIT!",
  },
  description:
    "多人協作的旅遊行程規劃器：一鍵排行程、群組共同編輯、地圖路徑與費用分帳。",
};

/**
 * 在畫面繪製前就依 localStorage / 系統偏好把 data-theme 寫上 <html>，避免深色使用者看到白閃。
 * 使用者按導覽列的切換鈕後會存進 localStorage，之後就以手動選擇為準。
 */
const themeScript = `(function(){try{var k=localStorage.getItem('shit:theme');var t=(k==='light'||k==='dark')?k:(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='light';}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="zh-Hant-TW"
      className={`${quicksand.variable} ${notoSansTC.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
