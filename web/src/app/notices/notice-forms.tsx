"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  closeDialog, DialogActions, DialogError, DialogForm, DialogSubject, DialogText, DialogTitle, ModalDialog,
} from "@/components/dialog/ModalDialog";
import {
  Button, buttonClassName, Field, FieldError, FieldHint, FieldLabel, TextArea, TextInput, VisuallyHidden,
} from "@/components/ui";
import { useEarlyInput, useEarlyText } from "@/components/account/use-early-input";
import { useFocusedFieldError } from "@/app/focused-field-error";
import { NOTICE_CATEGORY } from "@/notices/category";
import type { NoticeContent } from "@/notices/notices";
import formStyles from "@/app/questions/question-form.module.css";
import { myNoticeHref } from "./notice-links";
import styles from "./notice-form.module.css";

type ApiEnvelope<T> = { data?: T; error?: { message?: string } };
type PendingMutation = { path: string; body: string; key: string };
type MutationResult = { resource: { type: "notice" | "notice_request"; id: string }; state: string };

async function sendMutation<T>(
  path: string,
  value: unknown,
  pending: { current: PendingMutation | null },
): Promise<T> {
  const body = JSON.stringify(value);
  const previous = pending.current;
  const key = previous?.path === path && previous.body === body ? previous.key : crypto.randomUUID();
  pending.current = { path, body, key };
  let result: ApiEnvelope<T>;
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body,
    });
    result = await response.json();
  } catch {
    throw new Error("通信に失敗しました。時間をおいて再試行してください。");
  }
  if (!response.ok || !result.data) {
    throw new Error(result.error?.message ?? "処理に失敗しました。時間をおいて再試行してください。");
  }
  return result.data;
}

type Submission = "publish" | "review" | "hidden";
type Mode = "create" | "edit" | "resubmit";

/** 送信ボタンの文言。 */
const submitLabels: Record<Submission, string> = {
  publish: "公開する",
  review: "審査に提出する",
  hidden: "編集を保存する",
};

/** 審査の結果を受け取る手段の案内（審査の結果の通知 notice_review_decided）。 */
const reviewResult = "審査の結果は通知でお知らせします。";

/**
 * 入力欄の右に置く、保存した後の流れ（docs/DESIGN.md §9.11）。既存の設計（画面一覧設計書 NO-03〜05、
 * 画面遷移・状態遷移設計書 5・6節、MVP機能要件定義書 NO-27）にある条件だけで、新しい規則は足さない。
 * - `kind`：審査に回す申請の種類。新規（まだ公開していない）か、公開版への編集か。
 * - `hidden`：管理者により非表示中か。編集が承認されても非表示は解除されず、管理者の復元が必要（NO-27）。
 */
function flowSteps({ mode, submission, kind, hidden }: { mode: Mode; submission: Submission; kind: "new" | "edit"; hidden: boolean }): string[] {
  if (submission === "publish") {
    return mode === "create"
      ? ["「公開する」を押すと、すぐにお知らせの一覧に表示されます。", "公開した後の編集・削除は「自分のお知らせ」から行えます。"]
      : ["「公開する」を押すと、公開中のお知らせがすぐに編集した内容に変わります。", "削除は「自分のお知らせ」から行えます。"];
  }
  if (submission === "hidden") {
    return ["「編集を保存する」を押すと、内容が保存されます。", "管理者による非表示は続きます。編集しても非表示は解除されません。"];
  }
  const send = mode === "resubmit"
    ? "「再申請する」を押すと、新しい申請として管理者の審査に回ります。却下された申請は履歴に残ります。"
    : kind === "edit" ? "「審査に提出する」を押すと、編集した内容が管理者の審査に回ります。" : "「審査に提出する」を押すと、管理者の審査に回ります。";
  if (kind === "new") return [send, "審査中は内容を編集できません。申請の取り下げはできます。", `承認されると公開されます。${reviewResult}`];
  if (hidden) {
    return [
      send,
      "審査中は内容を編集できません。申請の取り下げはできます。",
      `承認されると編集した内容に変わりますが、管理者による非表示は続き、管理者が復元するまで公開されません。${reviewResult}`,
    ];
  }
  return [
    send,
    "審査中は内容を編集できません。そのあいだも、今公開している内容がそのまま表示されます。",
    `承認されると、編集した内容に変わります。却下・取り下げのときは、今の内容のままです。${reviewResult}`,
  ];
}

type FieldErrors = { title?: string; body?: string };

type FormProps = { cancelHref: string; listSearch?: string } & (
  | { mode: "create"; submission: "publish" | "review" }
  | { mode: "edit"; submission: Submission; noticeId: string; expectedVersion: number; initialContent: NoticeContent;
      /** 管理者により非表示中か。案内に反映する（NO-27）。 */
      hidden: boolean }
  | { mode: "resubmit"; submission: "review"; noticeId: string; requestId: string; expectedVersion: number; initialContent: NoticeContent;
      /** 再申請する申請の種類と、お知らせが管理者により非表示中か。案内に反映する（NO-27）。 */
      requestKind: "new" | "edit"; hidden: boolean }
);

/**
 * お知らせの作成・編集・却下後の再申請のフォーム（NO-03。docs/DESIGN.md §9.5・§9.11）。見出しの帯は各画面で置く。
 * 空の欄はブラウザーの検査で止め、文字数の誤りは欄の下に示す。誤りがなければ、`web/` と同じ行き先へ移る。
 * すぐに公開したときは公開中のお知らせ詳細（NO-02）、非表示中の編集を保存したときは自分のお知らせの詳細（NO-04）、
 * 審査に提出・再申請したときは申請詳細（NO-05）。
 */
export function NoticeForm(props: FormProps) {
  const router = useRouter();
  const { mode, submission, cancelHref } = props;
  const initialContent = mode === "create" ? undefined : props.initialContent;
  const [title, setTitle] = useState(initialContent?.title ?? "");
  const [body, setBody] = useEarlyText("notice-body", initialContent?.body ?? "");
  const form = useEarlyInput(["title", "body"], (name, value) => {
    if (name === "title") setTitle(value);
    else setBody(value);
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const focusedError = useFocusedFieldError();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [acceptedRequest, setAcceptedRequest] = useState<string | null>(null);
  const pending = useRef<PendingMutation | null>(null);
  const myNoticesHref = myNoticeHref({}, new URLSearchParams(props.listSearch));

  async function openNewRequest(id: string, position: URLSearchParams) {
    try {
      const response = await fetch(`/api/v1/me/notice-requests/${encodeURIComponent(id)}`, { cache: "no-store" });
      const result = await response.json() as ApiEnvelope<{ resourceId: string }>;
      if (!response.ok || !result.data) throw new Error();
      return myNoticeHref({ noticeId: result.data.resourceId, requestId: id }, position);
    } catch {
      throw new Error("申請は受け付けました。詳細を開けなかったため、もう一度お試しください。");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const position = new URLSearchParams(props.listSearch);
    if (acceptedRequest) {
      setBusy(true);
      try {
        router.replace(await openNewRequest(acceptedRequest, position));
        router.refresh();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "処理に失敗しました。");
      } finally {
        setBusy(false);
      }
      return;
    }
    // 空の欄はブラウザーの検査で止める。文字数は送る前に確かめ、欄の下に示す（サーバーでも同じ検査をする）。
    if (!event.currentTarget.reportValidity()) return;
    const found: FieldErrors = {};
    if ([...title.trim()].length > 100) found.title = "タイトルは100文字以内で入力してください。";
    if ([...body].length > 10000) found.body = "本文は10,000文字以内で入力してください。";
    const invalidId = found.title ? "notice-title" : found.body ? "notice-body" : undefined;
    // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
    flushSync(() => {
      setFieldErrors(found);
      focusedError.update(invalidId, found.title ?? found.body);
    });
    if (invalidId) {
      document.getElementById(invalidId)?.focus();
      return;
    }
    setBusy(true);
    try {
      const content = { title, body, categoryCode: NOTICE_CATEGORY.code };
      const path = mode === "create" ? "/api/v1/notices"
        : mode === "edit" ? `/api/v1/notices/${encodeURIComponent(props.noticeId)}/revisions`
          : `/api/v1/me/notice-requests/${encodeURIComponent(props.requestId)}/resubmission`;
      const result = await sendMutation<MutationResult>(path, mode === "create" ? content : {
        expectedVersion: props.expectedVersion, content,
      }, pending);
      let destination: string;
      if (result.resource.type === "notice_request") {
        const id = result.resource.id;
        if (mode === "create") {
          setAcceptedRequest(id);
          destination = await openNewRequest(id, position);
        } else {
          destination = myNoticeHref({ noticeId: props.noticeId, requestId: id }, position);
        }
      } else {
        destination = result.state === "public"
          ? `/notices/${encodeURIComponent(result.resource.id)}`
          : myNoticeHref({ noticeId: result.resource.id }, position);
      }
      router.replace(destination);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "処理に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  const locked = busy || Boolean(acceptedRequest);
  const kind = mode === "create" ? "new" : mode === "edit" ? "edit" : props.requestKind;
  const steps = flowSteps({ mode, submission, kind, hidden: mode === "create" ? false : props.hidden });
  const hasFieldError = Boolean(fieldErrors.title || fieldErrors.body);
  return (
    <div className={formStyles.layout}>
      <form ref={form} className={formStyles.form} method="post" onSubmit={submit} aria-busy={busy}
        // 編集では、「戻る」で開いたときに古い内容を復元させない（use-early-input.ts）。
        autoComplete={initialContent ? "off" : undefined}>
        {hasFieldError || error ? (
          <p key={focusedError.attempt} className={formStyles.formError} role="alert">
            {error ?? "入力内容を確認してください。"}
            {focusedError.message ? <VisuallyHidden>{focusedError.message}</VisuallyHidden> : null}
          </p>
        ) : null}
        <Field>
          <FieldLabel htmlFor="notice-title" required>タイトル</FieldLabel>
          <TextInput id="notice-title" name="title" value={title} required readOnly={locked}
            aria-invalid={fieldErrors.title ? true : undefined}
            aria-describedby={fieldErrors.title ? "notice-title-help notice-title-error" : "notice-title-help"}
            onChange={(event) => setTitle(event.target.value)} />
          <FieldHint id="notice-title-help">100文字まで</FieldHint>
          {fieldErrors.title ? <FieldError id="notice-title-error">{fieldErrors.title}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="notice-body" required>本文</FieldLabel>
          <TextArea id="notice-body" name="body" value={body} required rows={12} readOnly={locked}
            aria-invalid={fieldErrors.body ? true : undefined}
            aria-describedby={fieldErrors.body ? "notice-body-help notice-body-error" : "notice-body-help"}
            onChange={(event) => setBody(event.target.value)} />
          <FieldHint id="notice-body-help">プレーンテキストで10,000文字まで</FieldHint>
          {fieldErrors.body ? <FieldError id="notice-body-error">{fieldErrors.body}</FieldError> : null}
        </Field>
        <dl className={styles.category}>
          <dt>カテゴリー</dt>
          <dd>{NOTICE_CATEGORY.name}</dd>
        </dl>
        <div className={formStyles.actions}>
          <Button type="submit" pill pending={busy}>
            {busy ? "処理中…" : acceptedRequest ? "申請詳細を開く" : mode === "resubmit" ? "再申請する" : submitLabels[submission]}
          </Button>
          <Link className={buttonClassName({ variant: "quiet" })} href={acceptedRequest ? myNoticesHref : cancelHref}>
            {acceptedRequest ? "自分のお知らせへ" : "キャンセル"}
          </Link>
        </div>
      </form>

      <aside className={formStyles.tips} aria-labelledby="notice-flow">
        <h2 id="notice-flow" className={formStyles.tipsTitle}>{kind === "edit" ? "保存した後の流れ" : "公開までの流れ"}</h2>
        <ol className={styles.steps}>
          {steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
        <p className={formStyles.tipsNote}>
          {submission === "review" ? "申請" : "公開"}の状況は<Link href={myNoticesHref}>自分のお知らせ</Link>で確認できます。画像は添付できません。
        </p>
      </aside>
    </div>
  );
}

/**
 * お知らせの本人削除（NO-04）と申請の取り下げ（NO-05）の最終確認（docs/DESIGN.md §8.4）。控えめな危険のボタンから開く。
 * 最初のフォーカスは「キャンセル」。閉じたときは開いたボタンへ戻し、確定できたときは `doneFocusId` の見出しへ移す
 * （削除・取り下げの後はボタンがなくなるため）。
 */
export function ConfirmNoticeAction({ operation, subject, target, version, hasPendingEdit = false, retentionDays, doneFocusId }: {
  operation: "delete" | "withdraw";
  subject: string;
  target: string;
  version: number;
  hasPendingEdit?: boolean;
  /** 削除済み本文を閲覧できる日数。サーバー側の `deletedNoticeRetentionDays` を渡す。 */
  retentionDays?: number;
  /** 確定した後にフォーカスを移す要素の ID（`tabIndex={-1}` の見出し）。 */
  doneFocusId: string;
}) {
  const router = useRouter();
  const opener = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const pending = useRef<PendingMutation | null>(null);
  const done = useRef(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const deleting = operation === "delete";
  const label = deleting ? "お知らせを削除" : "申請を取り下げる";

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setError(null);
    setBusy(true);
    try {
      await sendMutation(deleting ? `/api/v1/notices/${encodeURIComponent(target)}/deletion`
        : `/api/v1/me/notice-requests/${encodeURIComponent(target)}/withdrawal`,
        deleting ? { expectedVersion: version, confirmed: true } : { expectedVersion: version }, pending);
      done.current = true;
      closeDialog(form);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "処理に失敗しました。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button ref={opener} type="button" variant="dangerQuiet" aria-haspopup="dialog" onClick={() => {
        setError(null);
        setOpen(true);
      }}>
        {label}
      </Button>
      <ModalDialog open={open} onClose={() => setOpen(false)} labelledBy={titleId} describedBy={descriptionId}
        initialFocus={cancel} busy={busy}
        returnFocus={() => {
          if (!done.current) {
            opener.current?.focus();
            return;
          }
          done.current = false;
          document.getElementById(doneFocusId)?.focus();
        }}>
        <DialogForm onSubmit={confirm}>
          <DialogTitle id={titleId}>{label}</DialogTitle>
          <DialogSubject>{subject}</DialogSubject>
          <DialogText id={descriptionId}>
            {deleting
              ? `削除すると一般公開から外れ、本文は${retentionDays ? `削除から${retentionDays}日未満のみ` : "一定期間のみ"}閲覧できます。${hasPendingEdit ? "審査中の編集申請も同時に取り下げます。" : ""}`
              : "この申請の審査を取り消します。取り下げた内容は申請履歴に残ります。"}
          </DialogText>
          {error ? <DialogError>{error}</DialogError> : null}
          <DialogActions>
            <Button ref={cancel} type="button" variant="secondary" pending={busy} onClick={(event) => closeDialog(event.currentTarget)}>
              キャンセル
            </Button>
            <Button type="submit" variant="danger" pending={busy}>
              {busy ? "処理中…" : deleting ? "削除する" : "取り下げる"}
            </Button>
          </DialogActions>
        </DialogForm>
      </ModalDialog>
    </>
  );
}
