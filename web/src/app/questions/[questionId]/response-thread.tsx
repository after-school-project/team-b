"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { htmlDateTime } from "@/app/html-date-time";
import { noCapabilities } from "@/auth/capabilities";
import { ChatIcon } from "@/components/icons/Icons";
import { RestrictedMarkdown } from "@/components/markdown/RestrictedMarkdown";
import { ReportDialog } from "@/components/report/ReportDialog";
import { Avatar, Button, FieldError, FieldHint, MenuButton, MenuLink, MoreMenu, StatusBadge, TextArea } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import type { QuestionView } from "@/qa/questions";
import type { ResponseKind, ResponseView } from "@/qa/responses";
import { formatDateTime } from "../labels";
import { DeleteDialog } from "./delete-confirm";
import { QuestionDetail } from "./question-detail";
import { ResolutionToggle } from "./resolution-toggle";
import { VisibilityDialog } from "./visibility-action";
import styles from "./question.module.css";

/**
 * Q&A詳細（QA-02。docs/DESIGN.md §9.4）の画面の中身。質問・回答の入力欄・回答・コメント・返信のスレッドと、
 * 「その他の操作」（…）から開く操作（API-QA-05〜12・API-AD-07・08・API-MD-01）。
 *
 * - 一覧APIのフラットな配列を `parentResponseId` で木に組み立てる。親がまだ読み込まれていない投稿は先頭の階層に表示する。
 * - 操作の入口は、サーバーが返した `capabilities` で出し分ける。受付の可否は各APIで再認可する。
 * - 投稿・編集の後は、その投稿をAPI-QA-09で読み直して一覧へ反映する。削除の後は、読み直さずに削除済みの状態案内へ差し替える。
 *   読み込み済みの続きのページは保持する。
 * - 削除しても子の投稿は残る（API-QA-11）。削除した投稿は状態案内に変わり、子はその下に表示したままにする。
 * - 「…」から開いたダイアログを閉じたら「…」へフォーカスを戻す。削除したときは、削除済みの表示へフォーカスを移す。
 */

const kindLabels: Record<ResponseKind, string> = { answer: "回答", comment: "コメント", reply: "返信" };

const bodyLimits: Record<ResponseKind, number> = { answer: 10_000, comment: 2_000, reply: 2_000 };
const pageLimit = 50;

/** 質問の本体の枠のID。質問を削除した後のフォーカス先。枠は再取得の後も同じ要素として残る。 */
const questionAreaId = "question-area";

type Page = { items: ResponseView[]; nextCursor: string | null; totalCount: number };
type ApiBody<T> = {
  data?: T;
  error?: { code: string; fields?: { path: string; message: string }[] };
  meta?: { page?: { nextCursor: string | null } };
};

/** 「…」から開くダイアログ。`back` は閉じたときに「…」へフォーカスを戻す関数。 */
type Dialog = { type: "delete" | "visibility" | "report"; back: () => void } | null;

async function fetchResponse(responseId: string): Promise<ResponseView | null> {
  try {
    const response = await fetch(`/api/v1/responses/${encodeURIComponent(responseId)}`, { cache: "no-store" });
    if (!response.ok) return null;
    const body: ApiBody<ResponseView> | null = await response.json().catch(() => null);
    return body?.data ?? null;
  } catch {
    return null;
  }
}

/** 返信先として、子の投稿に付ける操作の名前と種類。回答にはコメント、コメント・返信には返信を付ける。 */
function childOf(parent: ResponseView): { kind: ResponseKind; label: string } {
  return parent.kind === "answer" ? { kind: "comment", label: "コメントする" } : { kind: "reply", label: "返信する" };
}

/**
 * 同じ投稿の2つの内容のうち、新しいほう。版番号は編集のたびに増えるため、両方に版番号があれば大きいほうを使う。
 * 削除・非表示で版番号のない状態案内になった応答は、版番号で比べられないため、届いた内容を使う。
 */
function newer(shown: ResponseView, incoming: ResponseView): ResponseView {
  // 削除は元に戻せないため、削除済みと分かった投稿は、遅れて届いた削除前の応答で上書きしない。
  if (shown.publicationState === "deleted") return shown;
  return shown.version !== null && incoming.version !== null && shown.version > incoming.version ? shown : incoming;
}

/** 削除の確認・通報に示す本文の冒頭。改行をまとめ、長い本文は省略する。 */
function excerpt(markdown: string): string {
  const text = markdown.replace(/\s+/g, " ").trim();
  const characters = [...text];
  return characters.length > 60 ? `${characters.slice(0, 60).join("")}…` : text;
}

/** 要素へフォーカスを移す。画面を描き直した後に移すため、次の描画まで待つ。 */
function focusLater(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

/** 操作の結果の案内（成功。§8.5）。いつも置いておき、文字が入ったときに読み上げる。 */
function StatusNote({ text }: { text: string }) {
  return <p className={text ? styles.statusNote : styles.statusEmpty} role="status">{text}</p>;
}

type CreateTarget = { kind: ResponseKind; parentResponseId: string | null };

/**
 * 回答・コメント・返信の入力欄（§9.4）。左に自分の頭文字のアイコン、右にラベル（小さく常時表示）・本文・「投稿する」を置く。
 * 編集のときは、投稿の横に頭文字のアイコンがあるため、アイコンを出さずに今の本文を入れて開く。
 */
/**
 * 新しい投稿の作成（POST）を、件数を数える本体（QuestionConversation）へ伝える。入力欄は入れ子の投稿の中にもあるため、Context で渡す。
 * - `snapshot`：今表示している画面の取得結果（全体の件数を含む）。作成を始めるときに控える。
 * - `created`：作成が成功したときに、作成した投稿の ID と、作成を始めたときの `snapshot` を渡す。
 * 画面の再取得（解決状態の切り替えなど）と作成は順序が前後するため、作成を始めた後に届いた取得結果の件数には、
 * 新しい投稿が含まれるか分からない。本体はその場合に件数を足さず、取り直して確かめる（`created` の説明）。
 */
type CreatedNotice = { snapshot: unknown; created: (responseId: string, startedWith: unknown) => void };
const CreatedContext = createContext<CreatedNotice>({ snapshot: null, created: () => undefined });

function ResponseForm({ questionId, create, edit, label, placeholder, viewerName, compact = false, focusOnMount = false,
  onSaved, onCancel, onReload }: {
  questionId: string;
  create?: CreateTarget;
  edit?: ResponseView;
  label: string;
  placeholder?: string;
  /** 自分の表示名（頭文字のアイコン）。 */
  viewerName: string;
  /** コメント・返信・編集の小さい入力欄。 */
  compact?: boolean;
  /** 開いたときに本文の欄へフォーカスを移す（「…」の「編集」から開いたとき）。 */
  focusOnMount?: boolean;
  onSaved: (view: ResponseView | null, responseId: string) => void;
  onCancel?: () => void;
  onReload?: () => void;
}) {
  const kind = edit?.kind ?? create!.kind;
  const limit = bodyLimits[kind];
  const fieldId = `response-body-${edit?.id ?? `${create!.kind}-${create!.parentResponseId ?? "question"}`}`;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const inFlight = useRef(false);
  // 保存結果を確認できなかった送信。同じ内容で送り直すときは、同じ再送キーと、初回の送信を始めたときの取得結果を使う。
  // 初回の送信で保存されていれば、その後の取得結果の件数にはすでに含まれるため、再送の時点の取得結果を控えると二重に数える。
  const pending = useRef<{ body: string; key: string; startedWith: unknown } | null>(null);
  const counter = useContext(CreatedContext);

  useEffect(() => {
    if (focusOnMount) document.getElementById(fieldId)?.focus();
  }, [focusOnMount, fieldId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || conflict) return;
    const formElement = event.currentTarget;
    const bodyMarkdown = String(new FormData(formElement).get("bodyMarkdown") ?? "");
    if (!bodyMarkdown.trim() || [...bodyMarkdown].length > limit) {
      // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
      flushSync(() => {
        setError(`本文は${limit.toLocaleString("ja-JP")}文字以内で入力してください。`);
        setNotice("入力内容を確認してください。");
      });
      document.getElementById(fieldId)?.focus();
      return;
    }

    const body = JSON.stringify(edit
      ? { expectedVersion: edit.version, bodyMarkdown }
      : { kind, parentResponseId: create!.parentResponseId, bodyMarkdown });
    const resend = pending.current?.body === body ? pending.current : null;
    const key = resend?.key ?? crypto.randomUUID();
    const startedWith = resend ? resend.startedWith : counter.snapshot;
    pending.current = { body, key, startedWith };
    inFlight.current = true;
    setSending(true);
    setNotice("");
    setError("");
    try {
      const response = await fetch(edit
        ? `/api/v1/responses/${encodeURIComponent(edit.id)}`
        : `/api/v1/questions/${encodeURIComponent(questionId)}/responses`, {
        method: edit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body,
      });
      const result: ApiBody<{ resource?: { type: string; id: string } }> | null = await response.json().catch(() => null);
      const resource = result?.data?.resource;
      if (response.ok && resource?.type === "response" && typeof resource.id === "string") {
        pending.current = null;
        if (!edit) {
          formElement.reset();
          counter.created(resource.id, startedWith);
        }
        onSaved(await fetchResponse(resource.id), resource.id);
        return;
      }
      if (!result || response.ok || response.status >= 500) throw new Error("Save result unavailable");
      pending.current = null;
      const code = result.error?.code;
      if (response.status === 409 && code === "VERSION_CONFLICT") {
        setConflict(true);
        setNotice(`${kindLabels[kind]}が更新されています。入力内容を控えてから、最新の内容を読み込んでください。`);
      } else if (response.status === 409 && code === "STATE_CONFLICT") {
        setNotice("投稿先が削除または非表示になったため、投稿できません。画面を再読込して確認してください。");
      } else if (response.status === 422) {
        const fields = result.error?.fields ?? [];
        const bodyError = fields.find(({ path }) => path === "bodyMarkdown");
        if (bodyError) setError(bodyError.message || `本文は${limit.toLocaleString("ja-JP")}文字以内で入力してください。`);
        setNotice(fields.some(({ path }) => path === "parentResponseId")
          ? "投稿先が見つかりません。画面を再読込して確認してください。"
          : "入力内容を確認してください。");
      } else if (response.status === 403 && code === "PROFILE_WRITE_RESTRICTED") {
        setNotice("プロフィールが非表示のため、投稿・編集できません。");
      } else if ([401, 403, 404].includes(response.status)) {
        setNotice(`現在この${kindLabels[kind]}を保存できません。ログイン状態や投稿・編集の権限を確認してください。`);
      } else {
        setNotice(`${kindLabels[kind]}を保存できませんでした。時間をおいてもう一度お試しください。`);
      }
    } catch {
      setNotice("保存結果を確認できませんでした。内容を変えずにもう一度送信すると、同じ操作として確認できます。");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return (
    <form id={`${fieldId}-form`} className={cx(styles.composer, compact && styles.composerCompact, edit && styles.composerEdit)}
      method="post" onSubmit={submit} noValidate aria-busy={sending}>
      {edit ? null : <Avatar name={viewerName} size={compact ? "sm" : "md"} />}
      <div className={styles.composerMain}>
        {notice ? <p className={styles.formError} role="alert">{notice}</p> : null}
        <label className={styles.composerLabel} htmlFor={fieldId}>{label}</label>
        <TextArea id={fieldId} name="bodyMarkdown" required readOnly={sending} className={styles.composerInput}
          rows={edit ? 4 : compact ? 2 : 3} placeholder={placeholder} defaultValue={edit?.content?.bodyMarkdown}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-help ${fieldId}-error` : `${fieldId}-help`} />
        {error ? <FieldError id={`${fieldId}-error`}>{error}</FieldError> : null}
        <div className={styles.composerFoot}>
          <FieldHint id={`${fieldId}-help`} className={styles.composerHint}>
            {limit.toLocaleString("ja-JP")}文字以内。Markdownが使えます。HTML、脚注、HTTP・HTTPS以外のリンクは使えません。
            山かっこを文字として書くときはコード（`）で囲んでください。
          </FieldHint>
          <div className={styles.composerActions}>
            {conflict && onReload ? <Button variant="text" compact type="button" onClick={onReload}>
              最新の内容を読み込む
            </Button> : null}
            {onCancel ? <Button variant="quiet" compact type="button" onClick={onCancel} disabled={sending}>
              キャンセル
            </Button> : null}
            <Button type="submit" compact pill pending={sending} disabled={conflict}>
              {sending ? "送信中…" : edit ? "保存する" : "投稿する"}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

/** 開いている投稿のフォーム。`token` はフォームを開くたびに変わり、閉じて開き直したフォームを別のものとして区別する。 */
type Open = { mode: "respond" | "edit"; id: string; token: number } | null;

type FormControls = {
  open: Open;
  openForm: (mode: "respond" | "edit", id: string) => void;
  /** 指定したフォームが今も開いていれば閉じる。省略すると、開いているフォームを閉じる。 */
  closeForm: (token?: number) => void;
};

/** URL の `#response-{id}` が示す投稿の ID。サーバーでの描画とハイドレーションの間は null とする。 */
function responseIdFromHash(hash: string): string | null {
  return /^#response-([0-9a-f-]{36})$/i.exec(hash)?.[1].toLowerCase() ?? null;
}

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function ResponseItem({ response, childrenOf, depth, questionId, viewerName, targetId, forms, onSaved, onReload, onDeleted, onStatus }: {
  response: ResponseView;
  childrenOf: (id: string) => ResponseView[];
  depth: number;
  questionId: string;
  viewerName: string;
  /** 自分のQ&A（GE-05）などから開いた投稿（`#response-{id}`）。周りまで薄い色で示す。 */
  targetId: string | null;
  forms: FormControls;
  onSaved: (view: ResponseView | null, responseId: string) => void;
  onReload: (responseId: string) => Promise<boolean>;
  onDeleted: (response: ResponseView) => void;
  onStatus: (text: string) => void;
}) {
  const { open, openForm, closeForm } = forms;
  const [dialog, setDialog] = useState<Dialog>(null);
  const children = childrenOf(response.id);
  const kind = kindLabels[response.kind];
  const child = childOf(response);
  const responding = open?.mode === "respond" && open.id === response.id;
  const editing = open?.mode === "edit" && open.id === response.id;
  const anchorId = `response-${response.id}`;
  const { capabilities } = response;
  // 保存したフォームだけを閉じる。保存を待つ間に閉じて開き直したフォームや、別のフォームは開いたままにする。
  const savedFrom = (token: number) => (view: ResponseView | null, responseId: string) => {
    closeForm(token);
    onSaved(view, responseId);
  };
  const hasMenu = response.content !== null && (capabilities.canEdit || (capabilities.canDelete && response.version !== null)
    || capabilities.canHide || capabilities.canRestore || capabilities.canReport);

  return (
    <li className={cx(styles.responseItem, depth === 0 && styles.topLevel)}>
      {response.content === null ? (
        <article className={cx(styles.response, targetId === response.id && styles.targeted)} id={anchorId} tabIndex={-1}
          aria-label={kind}>
          <span className={styles.withheldAvatar} aria-hidden="true" />
          <div className={styles.withheldResponse}>
            <StatusBadge tone="neutral">{response.publicationState === "deleted" ? "削除済み" : "非表示"}</StatusBadge>
            <p>{response.publicationState === "deleted" ? `この${kind}は削除されました。` : `この${kind}は現在表示できません。`}</p>
          </div>
        </article>
      ) : (
        <article className={cx(styles.response, targetId === response.id && styles.targeted)} id={anchorId} tabIndex={-1}
          aria-label={`${response.author.displayName}さんの${kind}`}>
          <Avatar name={response.author.displayName} size={response.kind === "answer" ? "md" : "sm"} />
          <div className={styles.responseMain}>
            <div className={styles.responseHead}>
              <p className={styles.responseMeta}>
                <Link className={styles.authorLink} href={`/users/${encodeURIComponent(response.author.userId)}`}>
                  {response.author.displayName}
                </Link>
                <span className={cx(styles.kind, response.kind === "answer" && styles.kindAnswer)}>{kind}</span>
                {response.publicationState === "hidden" ? <StatusBadge tone="neutral">非表示</StatusBadge> : null}
                <span className={styles.responseTime}>
                  <time dateTime={htmlDateTime(response.createdAt)}>{formatDateTime(response.createdAt)}</time>
                  {response.updatedAt !== response.createdAt ? "（編集済み）" : null}
                </span>
              </p>
              {hasMenu ? (
                <MoreMenu label={`${response.author.displayName}さんの${kind}のその他の操作`} className={styles.responseMore}>
                  {capabilities.canEdit ? (
                    <MenuButton onSelect={() => openForm("edit", response.id)}>{kind}を編集</MenuButton>
                  ) : null}
                  {capabilities.canDelete && response.version !== null ? (
                    <MenuButton danger dialog onSelect={(back) => setDialog({ type: "delete", back })}>{kind}を削除</MenuButton>
                  ) : null}
                  {capabilities.canHide || capabilities.canRestore ? (
                    <MenuButton danger={capabilities.canHide} dialog onSelect={(back) => setDialog({ type: "visibility", back })}>
                      {kind}を{capabilities.canHide ? "非表示にする" : "復元する"}
                    </MenuButton>
                  ) : null}
                  {capabilities.canReport ? (
                    <MenuButton dialog onSelect={(back) => setDialog({ type: "report", back })}>{kind}を通報</MenuButton>
                  ) : null}
                </MoreMenu>
              ) : null}
            </div>
            {response.publicationState === "hidden" ? <p className={styles.hiddenNote}>
              この{kind}は管理者により非表示になっています。内容は本人と権限のある管理者だけに表示されます。
            </p> : null}
            {editing ? (
              <ResponseForm key={`${open.token}:${response.version}`} questionId={questionId} edit={response}
                label={`${kind}の本文`} viewerName={viewerName} compact focusOnMount onSaved={savedFrom(open.token)}
                onCancel={() => {
                  closeForm(open.token);
                  focusLater(anchorId);
                }}
                onReload={() => onReload(response.id)} />
            ) : (
              <div className={styles.responseBody}>
                <RestrictedMarkdown source={response.content.bodyMarkdown} headingLevel={3} />
              </div>
            )}
            {!editing && capabilities.canRespond ? (
              <div className={styles.responseActions}>
                <button type="button" className={cx(styles.action, styles.actionSmall)} aria-expanded={responding}
                  aria-controls={responding ? `response-body-${child.kind}-${response.id}-form` : undefined}
                  onClick={() => (responding ? closeForm() : openForm("respond", response.id))}>
                  <ChatIcon size={18} />
                  {child.label}
                </button>
              </div>
            ) : null}
            {responding && capabilities.canRespond ? (
              <ResponseForm key={open.token} questionId={questionId}
                create={{ kind: child.kind, parentResponseId: response.id }} label={`${kindLabels[child.kind]}の本文`}
                placeholder={`${kindLabels[child.kind]}を書く`} viewerName={viewerName} compact
                onSaved={savedFrom(open.token)} onCancel={() => closeForm(open.token)} />
            ) : null}
          </div>
          {capabilities.canDelete && response.version !== null ? (
            <DeleteDialog open={dialog?.type === "delete"} onClose={() => setDialog(null)} returnFocus={dialog?.back}
              target="response" id={response.id} version={response.version} label={`${kind}を削除`}
              subject={excerpt(response.content.bodyMarkdown)}
              description={`削除すると、この${kind}の本文は表示されなくなり、元に戻せません。${
                response.kind === "answer" ? "この回答へのコメント・返信" : `この${kind}への返信`
              }は削除されず、そのまま表示されます。`}
              onDeleted={() => onDeleted(response)} />
          ) : null}
          {(capabilities.canHide || capabilities.canRestore) && response.version !== null ? (
            <VisibilityDialog open={dialog?.type === "visibility"} onClose={() => setDialog(null)} returnFocus={dialog?.back}
              target="response" id={response.id} kind={kind} version={response.version}
              visibility={capabilities.canHide ? "hidden" : "public"} onChanged={() => onReload(response.id)} onStatus={onStatus} />
          ) : null}
          {capabilities.canReport ? (
            <ReportDialog open={dialog?.type === "report"} onClose={() => setDialog(null)} returnFocus={dialog?.back}
              type="response" id={response.id} kind={kind}
              label={`${response.author.displayName}：${excerpt(response.content.bodyMarkdown)}`} />
          ) : null}
        </article>
      )}
      {children.length ? (
        <ol className={cx(styles.children, depth >= 2 && styles.flat)}>
          {children.map((item) => (
            <ResponseItem key={item.id} response={item} childrenOf={childrenOf} depth={depth + 1} questionId={questionId}
              viewerName={viewerName} targetId={targetId} forms={forms} onSaved={onSaved} onReload={onReload}
              onDeleted={onDeleted} onStatus={onStatus} />
          ))}
        </ol>
      ) : null}
    </li>
  );
}

export type QuestionConversationProps = {
  question: QuestionView;
  /** 最初のページの回答・コメント・返信と、全体の件数。 */
  initial: Page;
  /** 自分の表示名（入力欄の頭文字のアイコン）。 */
  viewerName: string;
  /** 質問に回答・コメントできない理由の案内。表示しない場合は null。 */
  unavailableReason: string | null;
};

export function QuestionConversation({ question, initial, viewerName, unavailableReason }: QuestionConversationProps) {
  const router = useRouter();
  // `pages` は一覧APIから読み込んだ投稿（投稿順）、`added` はこの画面で新しく投稿した投稿（投稿した順）。
  // 新しい投稿は、まだ読み込んでいない続きのページの投稿よりも後に作られているため、読み込み済みの投稿の後ろに置く。
  // 続きのページに含まれていれば、そのページの位置へ移す。両方を同時に更新するため、1つの状態にまとめる。
  const [thread, setThread] = useState<{ pages: ResponseView[]; added: ResponseView[] }>({
    pages: initial.items, added: [],
  });
  const [nextCursor, setNextCursor] = useState(initial.nextCursor);
  // この画面で新しく投稿した件数（`snapshot` の取得結果の件数に含まれない分）。画面を再取得したら、取得結果の件数に
  // 含まれるため数え直す。件数が同じでも取得し直した結果なら数え直すよう、取得結果そのもの（`initial`）で比べる。
  const [posted, setPosted] = useState({ snapshot: initial, count: 0 });
  if (posted.snapshot !== initial) setPosted({ snapshot: initial, count: 0 });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState("");
  const [questionStatus, setQuestionStatus] = useState("");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [open, setOpen] = useState<Open>(null);
  const [commenting, setCommenting] = useState(false);
  const targetId = useSyncExternalStore(subscribeHash, () => responseIdFromHash(window.location.hash), () => null);
  const focusId = useRef<string | null>(null);
  const formToken = useRef(0);
  // 画面で反映した投稿ごとの反映の順番。取得を始めた後に反映した内容を、遅れて届いた一覧で巻き戻さないために使う。
  const sequence = useRef(0);
  const replacedAt = useRef(new Map<string, number>());

  useEffect(() => {
    if (!focusId.current) return;
    document.getElementById(`response-${focusId.current}`)?.focus();
    focusId.current = null;
  }, [thread]);

  // GE-05 などから開いた投稿（`#response-{id}`）を色で示す。最初のページにないときは、API-QA-09 で読み込んで加え、
  // フォーカスを移す。画面の再取得（質問の削除など）で `initial` が変わっても繰り返さないよう、最初の表示で1回だけ行う。
  const anchorHandled = useRef(false);
  useEffect(() => {
    if (anchorHandled.current) return;
    anchorHandled.current = true;
    const responseId = responseIdFromHash(window.location.hash);
    if (!responseId || initial.items.some(({ id }) => id === responseId)) return;
    // 取得を待つ間に利用者がフォーカスを移した（回答欄に入力し始めたなど）場合は、投稿を表示するだけにする。
    const focusedAtStart = document.activeElement;
    void fetchResponse(responseId).then((view) => {
      if (!view || view.questionId !== question.id) return;
      if (document.activeElement === focusedAtStart) focusId.current = view.id;
      replace(view);
    });
  });

  const forms: FormControls = {
    open,
    openForm: (mode, id) => setOpen({ mode, id, token: ++formToken.current }),
    closeForm: (token) => setOpen((current) => (token === undefined || current?.token === token ? null : current)),
  };

  const { pages, added } = thread;
  const paged = new Set(pages.map(({ id }) => id));
  const items = [...pages, ...added.filter(({ id }) => !paged.has(id))];
  const loaded = new Set(items.map(({ id }) => id));
  const byParent = new Map<string | null, ResponseView[]>();
  for (const item of items) {
    const parent = item.parentResponseId !== null && loaded.has(item.parentResponseId) ? item.parentResponseId : null;
    byParent.set(parent, [...byParent.get(parent) ?? [], item]);
  }
  const childrenOf = (id: string) => byParent.get(id) ?? [];
  const roots = byParent.get(null) ?? [];
  const totalCount = Math.max(posted.snapshot.totalCount + posted.count, items.length);

  /**
   * 1件の最新の内容を、表示中の位置のまま差し替える。表示していない投稿は、新しい投稿として末尾に加える。
   * 個別取得の応答は届く順が前後するため、表示中より古い版の応答では差し替えない。
   */
  function replace(view: ResponseView) {
    replacedAt.current.set(view.id, ++sequence.current);
    setThread((current) => {
      const swap = (items: ResponseView[]) => items.map((item) => (item.id === view.id ? newer(item, view) : item));
      if (current.pages.some(({ id }) => id === view.id)) return { ...current, pages: swap(current.pages) };
      if (current.added.some(({ id }) => id === view.id)) return { ...current, added: swap(current.added) };
      return { ...current, added: [...current.added, view] };
    });
  }

  /**
   * 続きのページを、読み込み済みの投稿の後ろに投稿順のまま加える。表示中の投稿は一覧の位置へ移し、内容は版番号の新しいほうを
   * 使う。版番号で比べられない場合は、取得を始めた後（`startedAt` より後）に画面で反映した内容を保つ。
   */
  function appendPage(views: ResponseView[], startedAt: number) {
    setThread((current) => {
      const shown = new Map([...current.pages, ...current.added].map((item) => [item.id, item]));
      const ids = new Set(views.map(({ id }) => id));
      const page = views.map((view) => {
        const item = shown.get(view.id);
        if (!item) return view;
        // 削除済みの投稿は、取得を始めた時点にかかわらず削除済みのままにする（`newer` と同じ）。
        // 両方に版番号があれば、届いた順にかかわらず新しい版を使う。版番号のない状態案内では比べられないため、
        // 取得を始めた後に画面で反映した内容を残す。
        if (item.publicationState === "deleted" || (item.version !== null && view.version !== null)) {
          return newer(item, view);
        }
        return (replacedAt.current.get(view.id) ?? 0) > startedAt ? item : view;
      });
      return {
        pages: [...current.pages.filter(({ id }) => !ids.has(id)), ...page],
        added: current.added.filter(({ id }) => !ids.has(id)),
      };
    });
  }

  /**
   * この画面で作成した投稿を件数に加える。同じ投稿を2回数えないよう、数えた ID を覚えておく。
   * - 作成を始めた後に画面を再取得していれば（表示中の取得結果が `startedWith` と違えば）、その件数に新しい投稿が
   *   含まれるか分からないため、足さない。
   * - どちらの場合も、作成の後に画面を取り直す。作成より前に始まった再取得が作成の後に届くと、新しい投稿を含まない件数に
   *   数え直してしまうため。取り直しは前の再取得の後に反映されるため、最後は作成を含む件数になる。
   */
  const counted = useRef(new Set<string>());
  function created(responseId: string, startedWith: unknown) {
    if (counted.current.has(responseId)) return;
    counted.current.add(responseId);
    setPosted((current) => (current.snapshot === startedWith ? { ...current, count: current.count + 1 } : current));
    router.refresh();
  }

  function saved(view: ResponseView | null, responseId: string) {
    const edited = loaded.has(responseId);
    if (view) {
      replace(view);
      setStatus(`${kindLabels[view.kind]}を${edited ? "保存" : "投稿"}しました。`);
      focusId.current = view.id;
    } else {
      setStatus(edited ? "保存しました。画面を再読込すると最新の内容を表示します。" : "投稿しました。画面を再読込すると表示されます。");
    }
  }

  /**
   * 削除した投稿を、削除済みの状態案内に差し替える。子の投稿は残るため、スレッドの位置はそのまま。
   * 削除済みの投稿は、だれが取得しても本文・著者・版番号のない同じ形になる（API-QA-09）ため、読み直さずに画面で作る。
   * 読み直しの失敗で成功の通知やフォーカスの移動が抜けないよう、差し替えと同時に行う。
   */
  function deleted(response: ResponseView) {
    // 削除した投稿に開いていたフォームだけを閉じる。ほかの投稿のフォームと下書きはそのまま残す。
    setOpen((current) => (current?.id === response.id ? null : current));
    focusId.current = response.id;
    replace({
      ...response, publicationState: "deleted", content: null, author: null, version: null, createdAt: null,
      updatedAt: null, capabilities: { ...noCapabilities },
    });
    setStatus(`${kindLabels[response.kind]}を削除しました。`);
  }

  async function reload(responseId: string) {
    const view = await fetchResponse(responseId);
    if (!view) {
      setLoadError("読み込めませんでした。もう一度お試しください。");
      return false;
    }
    if (!view.capabilities.canRespond) {
      setOpen((current) => current?.mode === "respond" && current.id === responseId ? null : current);
    }
    replace(view);
    return true;
  }

  async function loadMore() {
    if (!nextCursor || loading) return;
    setLoading(true);
    setLoadError("");
    const startedAt = sequence.current;
    try {
      const query = new URLSearchParams({ limit: String(pageLimit), cursor: nextCursor });
      const response = await fetch(`/api/v1/questions/${encodeURIComponent(question.id)}/responses?${query}`,
        { cache: "no-store" });
      const body: ApiBody<{ items: ResponseView[] }> | null = await response.json().catch(() => null);
      if (!response.ok || !body?.data) throw new Error("Load failed");
      appendPage(body.data.items, startedAt);
      setNextCursor(body.meta?.page?.nextCursor ?? null);
    } catch {
      setLoadError("読み込めませんでした。もう一度お試しください。");
    } finally {
      setLoading(false);
    }
  }

  const { capabilities, content, version } = question;
  const canAnswer = capabilities.canRespond;
  const hasMenu = content !== null && (capabilities.canEdit || (capabilities.canDelete && version !== null)
    || capabilities.canHide || capabilities.canRestore || capabilities.canReport);

  return (
    <CreatedContext.Provider value={{ snapshot: initial, created }}>
      {/* 質問を削除すると、この枠へフォーカスを移してから再取得する。枠は再取得の後も同じ要素として残る。 */}
      <div id={questionAreaId} className={styles.questionArea} tabIndex={-1}>
        <QuestionDetail
          question={question}
          responseCount={totalCount}
          status={<StatusNote text={questionStatus} />}
          menu={hasMenu ? (
            <MoreMenu label="質問のその他の操作" className={styles.postMore}>
              {capabilities.canEdit ? <MenuLink href={`/questions/${question.id}/edit`}>質問を編集</MenuLink> : null}
              {capabilities.canDelete && version !== null ? (
                <MenuButton danger dialog onSelect={(back) => setDialog({ type: "delete", back })}>質問を削除</MenuButton>
              ) : null}
              {capabilities.canHide || capabilities.canRestore ? (
                <MenuButton danger={capabilities.canHide} dialog onSelect={(back) => setDialog({ type: "visibility", back })}>
                  {capabilities.canHide ? "質問を非表示にする" : "質問を復元する"}
                </MenuButton>
              ) : null}
              {capabilities.canReport ? (
                <MenuButton dialog onSelect={(back) => setDialog({ type: "report", back })}>質問を通報</MenuButton>
              ) : null}
            </MoreMenu>
          ) : null}
          actions={canAnswer || (capabilities.canResolve && version !== null && question.resolution !== null) ? (
            <>
              {canAnswer ? (
                <button type="button" className={styles.action} aria-expanded={commenting}
                  aria-controls={commenting ? "response-body-comment-question-form" : undefined}
                  onClick={() => setCommenting((value) => !value)}>
                  <ChatIcon size={20} />
                  質問にコメントする
                </button>
              ) : null}
              {capabilities.canResolve && version !== null && question.resolution !== null ? (
                <ResolutionToggle questionId={question.id} version={version} resolution={question.resolution}
                  onStatus={setQuestionStatus} />
              ) : null}
            </>
          ) : null}
        >
          {commenting && canAnswer ? (
            <ResponseForm questionId={question.id} create={{ kind: "comment", parentResponseId: null }}
              label="コメントの本文" placeholder="質問にコメントを書く" viewerName={viewerName} compact
              onSaved={(view, responseId) => {
                setCommenting(false);
                saved(view, responseId);
              }} onCancel={() => setCommenting(false)} />
          ) : null}
        </QuestionDetail>
      </div>

      {canAnswer ? (
        <ResponseForm questionId={question.id} create={{ kind: "answer", parentResponseId: null }}
          label="回答の本文" placeholder="回答を書く" viewerName={viewerName} onSaved={saved} />
      ) : unavailableReason ? <p className={styles.unavailable}>{unavailableReason}</p> : null}

      <section className={styles.thread} aria-labelledby="question-responses">
        <h2 id="question-responses" className={styles.threadTitle}>
          回答・コメント<span className={styles.threadCount}>{totalCount}件</span>
        </h2>
        <StatusNote text={status} />
        {roots.length ? (
          <ol className={styles.responseList}>
            {roots.map((item) => (
              <ResponseItem key={item.id} response={item} childrenOf={childrenOf} depth={0} questionId={question.id}
                viewerName={viewerName} targetId={targetId} forms={forms} onSaved={saved} onReload={reload}
                onDeleted={deleted} onStatus={setStatus} />
            ))}
          </ol>
        ) : <p className={styles.empty}>まだ回答・コメントはありません。</p>}
        {loadError ? <p className={styles.formError} role="alert">{loadError}</p> : null}
        {nextCursor ? (
          <p className={styles.more}>
            <Button variant="secondary" type="button" onClick={loadMore} disabled={loading}>
              {loading ? "読み込み中…" : "さらに表示"}
            </Button>
          </p>
        ) : null}
      </section>

      {content !== null && version !== null && capabilities.canDelete ? (
        <DeleteDialog open={dialog?.type === "delete"} onClose={() => setDialog(null)} returnFocus={dialog?.back}
          target="question" id={question.id} version={version} label="質問を削除" subject={content.title}
          description="削除すると、質問のタイトルと本文は表示されなくなり、元に戻せません。回答・コメントは削除されず、そのまま表示されます。"
          onDeleted={() => {
            // 再取得でこの操作はなくなるため、先に質問の本体の枠（再取得の後も残る要素）へフォーカスを移す。
            document.getElementById(questionAreaId)?.focus();
            router.refresh();
          }} />
      ) : null}
      {content !== null && version !== null && (capabilities.canHide || capabilities.canRestore) ? (
        <VisibilityDialog open={dialog?.type === "visibility"} onClose={() => setDialog(null)} returnFocus={dialog?.back}
          target="question" id={question.id} kind="質問" version={version}
          visibility={capabilities.canHide ? "hidden" : "public"} onStatus={setQuestionStatus} />
      ) : null}
      {content !== null && capabilities.canReport ? (
        <ReportDialog open={dialog?.type === "report"} onClose={() => setDialog(null)} returnFocus={dialog?.back}
          type="question" id={question.id} label={content.title} />
      ) : null}
    </CreatedContext.Provider>
  );
}
