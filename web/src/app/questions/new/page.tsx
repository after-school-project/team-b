import type { Metadata } from "next";
import Link from "next/link";
import { canWriteContent } from "@/auth/access";
import { resolveReturnTo } from "@/auth/return-to";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon } from "@/components/icons/Icons";
import { PageHeader } from "@/components/ui";
import { readForScreen } from "@/db/screen-read";
import { listQuestionCategories } from "@/qa/questions";
import { QuestionForm } from "../question-form";
import styles from "../question-form.module.css";

export const metadata: Metadata = { title: "質問の新規作成" };

/** QA-03 質問の作成（docs/DESIGN.md §9.5）。作成・編集の画面の低い帯（ASK）にする。 */
export default async function NewQuestionPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const params = await searchParams;
  const { viewer, shell } = await requireAppScreen("/questions/new", params);
  const writable = canWriteContent(viewer);
  const from = resolveReturnTo(params.from);
  const cancelHref = from === "/questions" || from.startsWith("/questions?") ? from : "/questions";

  return (
    <AppShell viewer={shell} bleed>
      <PageHeader compact label="ASK" title="質問の新規作成"
        back={<Link className={styles.back} href={cancelHref}><ArrowLeftIcon size={18} />Q&A一覧へ</Link>} />
      <div className={styles.page}>
        {writable ? (
          <QuestionForm categories={await readForScreen(listQuestionCategories)} cancelHref={cancelHref} />
        ) : (
          <div className={styles.restricted}>
            <p>プロフィールが非表示の間は、質問を投稿できません。</p>
            <Link href={cancelHref}>Q&A一覧へ</Link>
          </div>
        )}
      </div>
    </AppShell>
  );
}
