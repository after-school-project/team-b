import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("HTTP セキュリティヘッダーの設定", () => {
  it("すべてのパスに nosniff・Referrer-Policy・X-Frame-Options を付ける", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toEqual([{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    }]);
  });

  it("X-Powered-By を付けない", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
