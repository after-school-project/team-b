import type { Metadata } from "next";
import Link from "next/link";
import formStyles from "@/app/questions/question-form.module.css";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon } from "@/components/icons/Icons";
import { PageHeader } from "@/components/ui";
import { EventForm } from "../event-form";

export const metadata: Metadata = { title: "イベントを作成" };

const jstDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * EV-03 新規作成（docs/DESIGN.md §9.12）。全所属が作成でき、学校職員は即時公開、在校生・卒業生は審査に提出する。
 * プロフィールが非表示の間は作成できないため、入力欄を出さずに理由と戻り先だけを出す。
 */
export default async function NewEventPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const { viewer, shell } = await requireAppScreen("/events/new", await searchParams);
  const canCreate = viewer.profileState === "public";
  return (
    <AppShell viewer={shell} bleed>
      <PageHeader compact label="NEW EVENT" title={canCreate ? "イベントを作成" : "イベントを作成できません"}
        back={<Link className={formStyles.back} href="/events"><ArrowLeftIcon size={18} />イベント一覧へ</Link>} />
      <div className={formStyles.page}>
        {canCreate ? (
          <EventForm mode="create" submission={viewer.baseRole === "staff" ? "publish" : "review"}
            minStartsAt={`${jstDate.format(new Date())}T00:00`} cancelHref="/events" />
        ) : (
          <div className={formStyles.restricted}>
            <p>プロフィールが非表示の間は、新しいイベントを作成できません。</p>
            <Link href="/events">一覧へ戻る</Link>
          </div>
        )}
      </div>
    </AppShell>
  );
}
