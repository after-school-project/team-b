import type { Metadata } from "next";
import Link from "next/link";
import { buttonClassName } from "@/components/ui";
import { StatePageFrame } from "./state-page-frame";
import styles from "./state-page.module.css";

export const metadata: Metadata = { title: "ページが見つかりません | After School Project" };

/**
 * 存在しないURLと、対象を表示できない場合（`notFound`）の画面。対象が存在するかを明かさない（画面遷移・状態遷移設計書 §4）。
 * Next.js はこの画面をすべてのページと一緒に描画するため、DBやセッションを読まない。そのため共通ナビも表示しない。
 */
export default function NotFound() {
  return (
    <StatePageFrame>
      <h1 className={styles.title}>ページが見つかりません</h1>
      <p className={styles.text}>URLが正しくないか、表示できないページです。</p>
      <div className={styles.actions}>
        <Link className={buttonClassName()} href="/">ホームへ戻る</Link>
      </div>
    </StatePageFrame>
  );
}
