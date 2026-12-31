import type { NextConfig } from "next";

/** 全站安全標頭：不准被別的網站嵌入、不准猜檔案類型、關掉用不到的裝置權限 */
const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // 首頁輪播 / 行程頁代表圖的文案在 server 端執行時才讀 docs/punchline.txt（改檔案就更新），
  // 部署時要明確把這個檔打包進去，不然線上讀不到
  outputFileTracingIncludes: {
    "/**": ["./docs/punchline.txt"],
  },
  experimental: {
    serverActions: {
      // 口袋名單批次匯入要收 Google Takeout 檔案（CSV / GeoJSON / KML），
      // 預設 1MB 不夠；放寬到 2MB。只影響 Server Action 收 request body 的上限。
      bodySizeLimit: "2mb",
    },
  },
};

export default nextConfig;
