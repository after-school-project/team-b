import type { NextConfig } from "next";

/**
 * すべての画面・API・静的ファイルの応答に付ける HTTP セキュリティヘッダー（#110 AC-12 の第1段階）。
 * CSP は画面への影響が大きいため含めない。Strict-Transport-Security は Vercel が付ける。
 */
export const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // 他サイトの iframe に埋め込ませない（クリックジャッキング対策）。
  { key: "X-Frame-Options", value: "DENY" },
] as const;

const nextConfig: NextConfig = {
  reactCompiler: false,
  cacheComponents: false,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: [...securityHeaders] }];
  },
};

export default nextConfig;
