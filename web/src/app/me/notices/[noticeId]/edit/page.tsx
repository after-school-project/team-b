import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon } from "@/components/icons/Icons";
import { PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { loadMyNotice } from "@/notices/notices";
import { NoticeForm } from "@/app/notices/notice-forms";
import { myNoticeHref, noticeListPosition } from "@/app/notices/notice-links";
import formStyles from "@/app/questions/question-form.module.css";

export const metadata: Metadata = { title: "お知らせを編集" };

/**
 * NO-03 お知らせの編集（docs/DESIGN.md §8.6・§9.11）。学校職員はすぐに反映（管理者により非表示中は非表示のまま保存）、
 * 卒業生は審査に提出する。審査中・削除済みなど編集できない状態では、理由と戻り先だけを示す。
 */
export default async function EditNoticePage({ params, searchParams }: {
  params: Promise<{ noticeId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { noticeId } = await params;
  const search = await searchParams;
  const { viewer, shell } = await requireAppScreen(`/me/notices/${encodeURIComponent(noticeId)}/edit`, search);
  const id = uuid.safeParse(noticeId);
  if (!id.success) notFound();

  let notice;
  try {
    notice = await readForScreen((db) => loadMyNotice(db, viewer, id.data));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const position = noticeListPosition(search);
  const cancelHref = myNoticeHref({ noticeId: notice.id }, position);
  const submission = viewer.baseRole === "staff"
    ? notice.publicationState === "hidden" ? "hidden" : "publish"
    : "review";
  return (
    <AppShell viewer={shell} bleed>
      <PageHeader compact label="EDIT" title="お知らせを編集"
        back={<Link className={formStyles.back} href={myNoticeHref({}, position)}><ArrowLeftIcon size={18} />自分のお知らせへ</Link>} />
      <div className={formStyles.page}>
        {notice.capabilities.canEdit && notice.publicContent ? (
          <NoticeForm key={notice.id} mode="edit" submission={submission} initialContent={notice.publicContent}
            hidden={notice.publicationState === "hidden"}
            noticeId={notice.id} expectedVersion={notice.version} cancelHref={cancelHref} listSearch={position.toString()} />
        ) : (
          <div className={formStyles.restricted}>
            <p>審査中、削除済み、または編集できない状態のお知らせです。</p>
            <Link href={cancelHref}>お知らせ詳細へ戻る</Link>
          </div>
        )}
      </div>
    </AppShell>
  );
}
