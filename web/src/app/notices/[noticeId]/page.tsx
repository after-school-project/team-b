import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import { cursorParamNames } from "@/app/cursor-pages";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { readForScreen } from "@/db/screen-read";
import { loadPublicNotice } from "@/notices/notices";
import { PublicNoticeDetail } from "../components";
import { withNoticeQuery } from "../notice-links";

export const metadata: Metadata = { title: "お知らせ" };

/**
 * NO-02 お知らせ詳細（docs/DESIGN.md §9.11）。公開版だけを表示する。
 * 一覧から来たときは一覧の位置（検索条件とページ）を URL に持ち、「お知らせ一覧へ」で同じ位置へ戻す。
 */
export default async function NoticePage({ params, searchParams }: {
  params: Promise<{ noticeId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { noticeId } = await params;
  const search = await searchParams;
  const { shell } = await requireAppScreen(`/notices/${encodeURIComponent(noticeId)}`, search);
  const parsedId = uuid.safeParse(noticeId);
  if (!parsedId.success) notFound();

  let notice;
  try {
    notice = await readForScreen((db) => loadPublicNotice(db, parsedId.data));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const position = new URLSearchParams();
  for (const key of ["q", ...cursorParamNames] as const) {
    const value = search[key];
    if (typeof value === "string" && value) position.set(key, value);
  }
  return (
    <AppShell viewer={shell} bleed>
      <PublicNoticeDetail notice={notice} listHref={withNoticeQuery("/notices", position)} />
    </AppShell>
  );
}
