import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { loadLoginId } from "@/auth/access";
import { loadPasskeySettings, recentLoginRemaining } from "@/auth/passkeys";
import { loginPathFor } from "@/auth/return-to";
import type { ScreenSearchParams } from "@/auth/screen";
import { getLoginSession } from "@/auth/server";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { Card, PageHeader, SectionHeading } from "@/components/ui";
import { readForScreen, withSafeScreenErrors } from "@/db/screen-read";
import styles from "./page.module.css";
import { SecuritySections } from "./security-sections";

export const metadata: Metadata = { title: "ログインとセキュリティ" };

/**
 * GE-07 ログインとセキュリティ（docs/DESIGN.md §9.24）。本人のログインIDの確認と、パスワード・パスキーの管理。
 * 入力の面の幅はマイプロフィール（GE-02）と同じにする。
 */
export default async function SecurityPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const { viewer, shell } = await requireAppScreen("/me/security", await searchParams);
  const requestHeaders = await headers();
  const login = await withSafeScreenErrors(() => getLoginSession(requestHeaders));
  // 上の確認の直後に、再発行などでセッションが失効した。
  if (!login) redirect(loginPathFor("/me/security"));
  const { username, settings } = await readForScreen(async (db) => ({
    username: await loadLoginId(db, viewer.userId), settings: await loadPasskeySettings(db, login),
  }));

  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="SECURITY" title="ログインとセキュリティ" description="ログインIDの確認と、パスワード・パスキーの管理ができます。" />
      <div className={styles.page}>
        <Card as="section" stack aria-labelledby="login-id-title">
          <SectionHeading id="login-id-title">ログインID</SectionHeading>
          <p className={styles.loginId}>{username}</p>
          <p className={styles.help}>ログインIDは学校が発行しています。変更はできません。</p>
        </Card>
        <SecuritySections username={username} settings={settings} recentLoginRemaining={recentLoginRemaining(settings)} />
      </div>
    </AppShell>
  );
}
