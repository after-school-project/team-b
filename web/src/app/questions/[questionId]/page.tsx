import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { uuid } from "@/api/request";
import { ApiError } from "@/api/response";
import { canWriteContent } from "@/auth/access";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon } from "@/components/icons/Icons";
import { readForScreen } from "@/db/screen-read";
import { loadQuestion, type QuestionView } from "@/qa/questions";
import { listResponses } from "@/qa/responses";
import { QuestionConversation } from "./response-thread";
import styles from "./question.module.css";

export const metadata: Metadata = { title: "質問" };

/** 最初に表示する回答・コメント・返信の件数。続きは画面の「さらに表示」で読み込む。 */
const firstPageLimit = 50;

/**
 * QA-02 Q&A詳細（docs/DESIGN.md §9.4）。SNS で投稿を開いたときの形で、質問の本体・回答の入力欄・回答・コメント・返信を並べる。
 * 質問が削除・非表示でも、残存する回答等はそれぞれの状態で表示する。編集・削除・通報・非表示・復元は「その他の操作」（…）にまとめる。
 */
export default async function QuestionPage({ params, searchParams }: {
  params: Promise<{ questionId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { questionId } = await params;
  const { viewer, shell } = await requireAppScreen(`/questions/${encodeURIComponent(questionId)}`, await searchParams);
  const id = uuid.safeParse(questionId);
  if (!id.success) notFound();

  let question: QuestionView;
  let responses: Awaited<ReturnType<typeof listResponses>>;
  try {
    [question, responses] = await readForScreen((db) => Promise.all([
      loadQuestion(db, viewer, id.data),
      listResponses(db, viewer, id.data, { limit: firstPageLimit, cursor: undefined }),
    ]));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const unavailableReason = question.publicationState !== "public"
    ? "この質問には新しい回答・コメントを投稿できません。"
    : canWriteContent(viewer) ? null : "プロフィールが非表示のため、回答・コメント・返信を投稿できません。";

  return (
    <AppShell viewer={shell} bleed>
      <div className={styles.page}>
        <p className={styles.topBar}>
          <Link className={styles.back} href="/questions"><ArrowLeftIcon size={20} />Q&A一覧へ</Link>
        </p>
        <QuestionConversation question={question} viewerName={shell.displayName} unavailableReason={unavailableReason}
          initial={{ items: responses.data.items, nextCursor: responses.page.nextCursor, totalCount: responses.page.totalCount }} />
      </div>
    </AppShell>
  );
}
