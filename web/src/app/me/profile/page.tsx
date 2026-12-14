import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import type { ScreenSearchParams } from "@/auth/screen";
import { PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { loadMyProfile } from "@/profile/my-profile";
import styles from "./page.module.css";
import { ProfileEditor } from "./profile-editor";

export const metadata: Metadata = { title: "マイプロフィール" };

/**
 * GE-02 マイプロフィール・編集（docs/DESIGN.md §9.7）。本人の公開情報・公開範囲・掲載希望・再公開申請を管理する。
 * ページの見出しの帯（PROFILE）の下に、入力の面を質問の作成（QA-03）と同じ幅で置く。
 */
export default async function MyProfilePage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const { viewer, shell } = await requireAppScreen("/me/profile", await searchParams);
  const profile = await readForScreen((db) => loadMyProfile(db, viewer.userId));

  return (
    <AppShell viewer={shell} bleed>
      <PageHeader label="PROFILE" title="マイプロフィール" description="公開表示名と、ほかの利用者に見せる項目を設定します。" />
      <div className={styles.page}>
        <ProfileEditor profile={profile} />
      </div>
    </AppShell>
  );
}
