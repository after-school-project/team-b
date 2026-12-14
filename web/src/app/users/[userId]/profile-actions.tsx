"use client";

import { useState } from "react";
import { ReportDialog } from "@/components/report/ReportDialog";
import { MenuButton, MoreMenu } from "@/components/ui";

type Report = { type: "profile" | "account"; back: () => void };

/**
 * ほかの利用者のプロフィール（GE-03）の「その他の操作」（…）。プロフィールとアカウントの通報（MD-01）をまとめる。
 * 非表示中はアカウントの通報だけを出し、対象を表示名の代わりにユーザーIDで示す（docs/DESIGN.md §9.7・§9.20）。
 * ダイアログを閉じると「…」へフォーカスを戻す。
 */
export function ProfileActions({ userId, displayName }: { userId: string; displayName: string | null }) {
  const [report, setReport] = useState<Report | null>(null);
  return (
    <>
      <MoreMenu label={displayName === null ? "このアカウントのその他の操作" : `${displayName}さんのその他の操作`}>
        {displayName === null ? null : (
          <MenuButton dialog onSelect={(back) => setReport({ type: "profile", back })}>プロフィールを通報</MenuButton>
        )}
        <MenuButton dialog onSelect={(back) => setReport({ type: "account", back })}>アカウントを通報</MenuButton>
      </MoreMenu>
      <ReportDialog key={report?.type} open={report !== null} onClose={() => setReport(null)} returnFocus={report?.back}
        type={report?.type ?? "account"} id={userId} label={displayName ?? userId} />
    </>
  );
}
