import type { Metadata } from "next";
import { loadLoginId } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { Card, PageHeader, SectionHeading } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import styles from "./page.module.css";
import { PasswordSection } from "./password-section";

export const metadata: Metadata = { title: "ログインとセキュリティ" };

/**
 * GE-07 ログインとセキュリティ（docs/DESIGN.md §9.24）。本人のログインIDの確認と、パスワードの変更。
 * 入力の面の幅はマイプロフィール（GE-02）と同じにする。
 */
export default async function SecurityPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const { viewer, shell } = await requireAppScreen("/me/security", await searchParams);
  const username = await readForScreen((db) => loadLoginId(db, viewer.userId));

  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="SECURITY" title="ログインとセキュリティ" description="ログインIDの確認と、パスワードの変更ができます。" />
      <div className={styles.page}>
        <Card as="section" stack aria-labelledby="login-id-title">
          <SectionHeading id="login-id-title">ログインID</SectionHeading>
          <p className={styles.loginId}>{username}</p>
          <p className={styles.help}>ログインIDは学校が発行しています。変更はできません。</p>
        </Card>
        <PasswordSection username={username} />
      </div>
    </AppShell>
  );
}
