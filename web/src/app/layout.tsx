import type { Metadata } from "next";
import { Inter, Noto_Sans_JP } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

/*
 * Webフォント（docs/DESIGN.md §5）。可変フォントをビルド時に取り込み、アプリと同じ配信元から返す。
 * 生成したフォントファミリー名は CSS 変数で <html> に付け、globals.css の --font-sans・--font-display から参照する。
 * subsets は先読みする範囲。日本語の文字は、ページで使ったときに unicode-range で分割したファイルから読み込む。
 */
const notoSansJp = Noto_Sans_JP({ subsets: ["latin"], variable: "--font-noto-sans-jp", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "After School Project",
  description: "学校・在校生・卒業生をつなぐコミュニティ",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" className={`${notoSansJp.variable} ${inter.variable}`}>
      <body>{children}</body>
    </html>
  );
}
