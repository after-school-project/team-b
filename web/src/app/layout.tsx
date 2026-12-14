import type { Metadata } from "next";
import { Inter, Noto_Sans_JP } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";
import { ResultsFocusReset } from "./results-focus";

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
      <body>
        {children}
        {/* 一覧の検索・ページ送りの応答を待つ間にほかの画面へ移ったら、結果の見出しへのフォーカスの要求を捨てる。 */}
        <ResultsFocusReset />
      </body>
    </html>
  );
}
