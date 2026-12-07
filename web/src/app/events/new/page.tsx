import type { Metadata } from "next";
import Link from "next/link";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { buttonClassName } from "@/components/ui";
import { EventForm } from "../event-form";
import formStyles from "../event-form.module.css";
import styles from "../page.module.css";

export const metadata: Metadata = { title: "イベントを作成" };

const jstDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" });

/** EV-03 新規作成。全所属が作成でき、学校職員は即時公開、在校生・卒業生は審査に提出する。 */
export default async function NewEventPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const { viewer, shell } = await requireAppScreen("/events/new", await searchParams);
  const canCreate = viewer.profileState === "public";
  return (
    <AppShell viewer={shell}>
      <div className={formStyles.formPage}>
        <nav aria-label="パンくず" className={styles.breadcrumbs}>
          <ol>
            <li><Link href="/events">イベント</Link></li>
            <li><span aria-current="page">新規作成</span></li>
          </ol>
        </nav>
        {canCreate ? (
          <EventForm mode="create" submission={viewer.baseRole === "staff" ? "publish" : "review"}
            minStartsAt={`${jstDate.format(new Date())}T00:00`} cancelHref="/events" />
        ) : (
          <>
            <h1 className={formStyles.title}>イベントを作成できません</h1>
            <p className={formStyles.lead}>プロフィールが非表示の間は、新しいイベントを作成できません。</p>
            <Link className={buttonClassName({ variant: "secondary", className: formStyles.fitContent })} href="/events">一覧へ戻る</Link>
          </>
        )}
      </div>
    </AppShell>
  );
}
