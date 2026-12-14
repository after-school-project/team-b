import type { Metadata } from "next";
import Link from "next/link";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon } from "@/components/icons/Icons";
import { PageHeader } from "@/components/ui";
import formStyles from "@/app/questions/question-form.module.css";
import { NoticeForm } from "../notice-forms";
import { myNoticeHref, noticeListPosition } from "../notice-links";

export const metadata: Metadata = { title: "お知らせを作成" };

/** NO-03 お知らせの作成（docs/DESIGN.md §8.6・§9.11）。低い帯（POST）とフォーム。自分のお知らせから来たときは、その一覧へ戻す。 */
export default async function NewNoticePage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell } = await requireAppScreen("/notices/new", params);
  const canCreate = viewer.profileState === "public" && viewer.baseRole !== "student";
  const fromMine = params.from === "mine";
  const position = fromMine ? noticeListPosition(params) : new URLSearchParams();
  const cancelHref = fromMine ? myNoticeHref({}, position) : "/notices";
  return (
    <AppShell viewer={shell} bleed>
      <PageHeader compact label="POST" title="お知らせを作成"
        back={<Link className={formStyles.back} href={cancelHref}><ArrowLeftIcon size={18} />{fromMine ? "自分のお知らせへ" : "お知らせ一覧へ"}</Link>} />
      <div className={formStyles.page}>
        {canCreate ? <NoticeForm mode="create" submission={viewer.baseRole === "staff" ? "publish" : "review"}
          cancelHref={cancelHref} listSearch={position.toString()} /> : (
          <div className={formStyles.restricted}>
            <p>{viewer.profileState !== "public"
              ? "プロフィールが非表示の間は、新しいお知らせを投稿できません。"
              : "お知らせを投稿できるのは学校職員と卒業生です。"}</p>
            <Link href={cancelHref}>一覧へ戻る</Link>
          </div>
        )}
      </div>
    </AppShell>
  );
}
