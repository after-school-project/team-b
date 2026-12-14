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
import { listQuestionCategories, loadQuestion } from "@/qa/questions";
import { QuestionForm } from "../../question-form";
import styles from "../../question-form.module.css";

export const metadata: Metadata = { title: "質問の編集" };

/** QA-03 質問の編集（docs/DESIGN.md §9.5）。作成と同じ低い帯（EDIT）にする。 */
export default async function EditQuestionPage({ params, searchParams }: {
  params: Promise<{ questionId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { questionId } = await params;
  const { viewer, shell } = await requireAppScreen(`/questions/${encodeURIComponent(questionId)}/edit`, await searchParams);
  const id = uuid.safeParse(questionId);
  if (!id.success) notFound();
  const question = await readForScreen((db) => loadQuestion(db, viewer, id.data)).catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  });
  if (!question.capabilities.canEdit || question.content === null) notFound();
  const { title, bodyMarkdown, category } = question.content;
  const categories = await readForScreen(listQuestionCategories);
  const detailHref = `/questions/${id.data}`;
  return (
    <AppShell viewer={shell} bleed>
      <PageHeader compact label="EDIT" title="質問の編集"
        back={<Link className={styles.back} href={detailHref}><ArrowLeftIcon size={18} />質問へ戻る</Link>} />
      <div className={styles.page}>
        <QuestionForm categories={categories} cancelHref={detailHref}
          edit={{ id: id.data, version: question.version, values: { title, bodyMarkdown, categoryCode: category.code } }} />
      </div>
    </AppShell>
  );
}
