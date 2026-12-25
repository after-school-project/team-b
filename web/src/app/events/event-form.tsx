"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { EventContent } from "@/events/event-detail";
import { requiredPlaceFields, type EventFormat } from "@/events/event-format";
import { useFocusedFieldError } from "@/app/focused-field-error";
import { useEarlyInput, useEarlyText } from "@/components/account/use-early-input";
import formStyles from "@/app/questions/question-form.module.css";
import noticeFormStyles from "@/app/notices/notice-form.module.css";
import {
  Button, buttonClassName, ChoiceChips, Field, FieldError, FieldHint, FieldLabel, TextArea, TextInput, VisuallyHidden,
} from "@/components/ui";
import { formatLabels } from "./labels";
import {
  sendMutation, SubmitError, type ApiEnvelope, type FieldErrors, type FieldName, type PendingMutation,
} from "./mutation-client";
import { myEventHref } from "./my-event-links";
import styles from "./event-form.module.css";

const jstParts = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

/** API の UTC 日時を `datetime-local` の値（日本時間・分単位）にする。 */
function toJstInput(value: string | null | undefined) {
  return value ? jstParts.format(new Date(value)).replace(" ", "T") : "";
}

/** `datetime-local` の値を日本時間のオフセット付き ISO 8601 にする。 */
function fromJstInput(value: string) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00+09:00` : value;
}

/**
 * 送信する日時。入力欄は分単位のため、初期値から変更していない日時は元の値（秒以下の精度）のまま送り、
 * 編集していない日時が切り捨てで変わらないようにする。
 */
function dateTimeValue(input: string, original: string | null | undefined) {
  if (input === "") return null;
  return original && input === toJstInput(original) ? original : fromJstInput(input);
}

/**
 * 新規申請の結果は申請IDだけを返すため、申請詳細（API-EV-08）からイベントIDを得る。
 * 取得できなくても申請は受け付けているため、null を返して完了の案内に切り替える。
 */
async function requestEventId(requestId: string): Promise<string | null> {
  try {
    const response = await fetch(`/api/v1/me/event-requests/${encodeURIComponent(requestId)}`, { cache: "no-store" });
    const result = await response.json() as ApiEnvelope<{ resourceId: string }>;
    return response.ok && result.data ? result.data.resourceId : null;
  } catch {
    return null;
  }
}

function optionalText(value: string) {
  return value.trim() === "" ? null : value;
}

type Submission = "publish" | "review" | "hidden";
type Mode = "create" | "edit" | "modify" | "resubmit";

const submitLabels: Record<Submission, string> = {
  publish: "公開する",
  review: "審査に提出する",
  hidden: "編集を保存する",
};

const reviewResult = "審査の結果は通知でお知らせします。";
// 承認で公開版を切り替えても強制非表示は解除しない（API設計書 §11・§17、MVP機能要件定義書 NO-27 と同じ扱い）。
const hiddenApproval = "承認されると内容は変わりますが、管理者による非表示は続き、管理者が復元するまで一般の一覧・詳細には表示されません。";

/**
 * 入力欄の右に置く、送信した後の流れ（docs/DESIGN.md §9.12。文言は基準のモック）。既存の設計（画面遷移・状態遷移設計書 5・6節）に
 * ある条件だけで、新しい規則は足さない。審査に回す申請が公開版への編集（`kind` が edit）のときは、承認で公開版が変わることを、
 * 管理者により非表示中（`hidden`）のときは、承認後も非表示が続くことを示す。
 */
function flowSteps({ mode, submission, kind, hidden }: { mode: Mode; submission: Submission; kind: "new" | "edit"; hidden: boolean }) {
  const approved = kind === "new" ? "承認されると公開されます。"
    : hidden ? hiddenApproval
      : mode === "modify" ? "承認されると、修正した内容に変わります。" : "承認されると、編集した内容に変わります。";
  if (mode === "modify") {
    return [
      "「修正を保存する」を押すと、審査中の申請の内容が変わります。",
      "最初に申請した日時のまま審査されます。",
      `${kind === "new" ? "承認されると、修正した内容で公開されます。" : approved}${reviewResult}`,
    ];
  }
  if (mode === "resubmit") {
    return [
      "「再申請する」を押すと、新しい申請として管理者の審査に回ります。却下された申請は履歴に残ります。",
      "審査中も内容を修正できます。申請の取り下げもできます。",
      `${approved}${reviewResult}`,
    ];
  }
  if (mode === "create") {
    return submission === "publish"
      ? ["「公開する」を押すと、すぐにイベントの一覧に表示されます。", "公開した後の編集・開催中止は「自分のイベント」から行えます。"]
      : [
        "「審査に提出する」を押すと、管理者の審査に回ります。",
        "審査中も内容を修正できます。申請の取り下げもできます。",
        `${approved}${reviewResult}`,
        "審査の前に開始日が過ぎたときは、開始日を直すまで審査されません。",
      ];
  }
  if (submission === "publish") {
    return ["「公開する」を押すと、公開中のイベントがすぐに編集した内容に変わります。", "開催中止は「自分のイベント」から行えます。"];
  }
  if (submission === "hidden") {
    return ["「編集を保存する」を押すと、公開内容が更新されます。", "管理者による非表示は続きます。編集しても非表示は解除されません。"];
  }
  return [
    "「審査に提出する」を押すと、編集した内容が管理者の審査に回ります。",
    hidden ? "審査中の申請は修正できます。" : "審査中は、今公開している内容がそのまま表示されます。審査中の申請は修正できます。",
    hidden ? `${approved}${reviewResult}` : "承認されると、編集した内容に変わります。却下・取り下げのときは、今の内容のままです。",
    "審査中に開催の終了日時を過ぎると、編集申請は自動で取り下げられます。",
  ];
}

/** 帯の下に置く、送信後の扱いの説明（置き換える前の画面の説明と同じ）。 */
function leadText(mode: Mode, submission: Submission, hidden: boolean) {
  const hiddenNote = hidden ? "管理者による非表示は、承認後も続きます。" : "";
  if (mode === "modify") return `審査中の申請を修正します。最初に申請した日時のまま審査されます。${hiddenNote}`;
  if (mode === "resubmit") return `却下された内容を修正して、新しい申請として提出します。却下された申請は履歴に残ります。${hiddenNote}`;
  if (submission === "publish") return "保存すると、すぐに利用者へ公開されます。";
  if (submission === "hidden") return "保存すると公開内容が更新されますが、管理者による非表示は続きます。";
  if (mode === "create") return "内容は審査に提出され、管理者に承認されると公開されます。";
  return hidden
    ? "編集内容は審査に提出され、承認後に公開内容へ反映されます。管理者による非表示は続きます。"
    : "編集内容は審査に提出され、承認後に公開内容へ反映されます。審査中は現在の公開内容が表示されます。";
}

/** 欄の ID。誤りがあるときのフォーカス先（画面の上からの順）。開催形式は選んでいる選択肢へ移す（ID を持たない）。 */
const fieldIds: Record<FieldName, string> = {
  title: "event-title",
  description: "event-description",
  startsAt: "event-starts-at",
  endsAt: "event-ends-at",
  format: "",
  venue: "event-venue",
  participationInfo: "event-participation",
  externalUrl: "event-external-url",
};

const formatOptions = (Object.keys(formatLabels) as EventFormat[]).map((value) => ({ value, label: formatLabels[value] }));

type FormProps = {
  cancelHref: string;
  submission: Submission;
  /** EV-04 から引き継いだ一覧条件（クエリ文字列）。保存後の本人一覧・申請詳細の URL に付ける。 */
  listPosition?: string;
} & (
  | { mode: "create"; minStartsAt: string }
  | {
    mode: "edit"; eventId: string; expectedVersion: number; initialContent: EventContent;
    /** 管理者による強制非表示中か。保存後も非表示が続くことを案内する。 */
    hidden: boolean;
  }
  | {
    /** modify は申請中修正（API-EV-09）、resubmit は却下後の再申請（API-EV-11）。 */
    mode: "modify" | "resubmit"; eventId: string; requestId: string;
    /** 申請の版。 */
    expectedVersion: number; initialContent: EventContent; hidden: boolean;
    /** 申請の種類。新規申請は開始日の下限がつき、編集申請は承認で公開版が変わる。 */
    requestKind: "new" | "edit";
    /** 新規申請の開始日の下限（今日の0時、日本時間）。編集申請では指定しない。 */
    minStartsAt?: string;
    /** 審査中の新規申請の開始日が過ぎている（開始日を直すまで審査されない）。 */
    needsDateCorrection?: boolean;
  }
);

/** 申請中修正・再申請の送信先。 */
function requestMutationPath(mode: "modify" | "resubmit", requestId: string) {
  const base = `/api/v1/me/event-requests/${encodeURIComponent(requestId)}`;
  return mode === "modify" ? base : `${base}/resubmission`;
}

/**
 * イベントの作成・編集・申請中の修正・却下後の再申請のフォーム（EV-03。docs/DESIGN.md §9.12）。見出しの帯は各画面で置く。
 * 空の欄と開始日の下限はブラウザーの検査で止め、終了日時・外部URLなどサーバーの検査の誤りは欄の下に示して、
 * 最初の誤りの欄へフォーカスを移す。誤りがなければ、`web/` と同じ行き先へ移る。すぐに公開はイベント詳細（EV-02）、
 * 非表示中の保存は自分のイベントの詳細（EV-04）、審査への提出・修正・再申請は申請詳細（EV-05）。
 */
export function EventForm(props: FormProps) {
  const router = useRouter();
  const { mode, submission, cancelHref, listPosition } = props;
  const initial = mode === "create" ? undefined : props.initialContent;
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useEarlyText(fieldIds.description, initial?.description ?? "");
  const [format, setFormat] = useState<EventFormat>(initial?.format ?? "in_person");
  const [startsAt, setStartsAt] = useState(toJstInput(initial?.startsAt));
  const [endsAt, setEndsAt] = useState(toJstInput(initial?.endsAt));
  const [venue, setVenue] = useEarlyText(fieldIds.venue, initial?.venue ?? "");
  const [participationInfo, setParticipationInfo] = useEarlyText(fieldIds.participationInfo, initial?.participationInfo ?? "");
  const [externalUrl, setExternalUrl] = useState(initial?.externalUrl ?? "");
  /** 欄の name と、その値を持つ state の対応。 */
  const setters = {
    title: setTitle, description: setDescription, startsAt: setStartsAt, endsAt: setEndsAt,
    "event-format": (value: string) => setFormat(value as EventFormat),
    venue: setVenue, participationInfo: setParticipationInfo, externalUrl: setExternalUrl,
  };
  const form = useEarlyInput(Object.keys(setters) as (keyof typeof setters)[], (name, value) => setters[name](value));
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const focusedError = useFocusedFieldError();
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState<string | null>(null);
  const pending = useRef<PendingMutation | null>(null);
  /** サーバーの検査の誤りを示した後に、フォーカスを移す欄。 */
  const focusField = useRef<FieldName | null>(null);
  const placeFields: readonly string[] = requiredPlaceFields[format];
  const locked = busy || completed !== null;
  const hidden = mode !== "create" && props.hidden;
  /** 新規作成と新規申請の修正・再申請は、開始日が今日以降（API設計書 §9）。 */
  const minStartsAt = mode === "edit" ? undefined : props.minStartsAt;
  const needsDateCorrection = mode === "modify" && Boolean(props.needsDateCorrection);
  /** 開始日の欄の誤り。画面上部の案内は保存するまで残し、欄の誤りは入力中の値が今日以降になったら外す。 */
  const startDateOverdue = needsDateCorrection && (!minStartsAt || !startsAt || startsAt < minStartsAt);
  const kind = mode === "create" ? "new" : mode === "edit" ? "edit" : props.requestKind;
  const myEventsHref = myEventHref({}, new URLSearchParams(listPosition));

  // 誤りの案内を描画した後に、最初の誤りの欄へフォーカスを移す（欄は送信中も readOnly で、無効にはしない）。
  useEffect(() => {
    const field = focusField.current;
    if (!field || busy) return;
    focusField.current = null;
    const target = field === "format"
      ? document.querySelector<HTMLInputElement>('input[name="event-format"]:checked')
      : document.getElementById(fieldIds[field]);
    target?.focus();
  }, [fieldErrors, busy]);

  /** 開催形式を変えた場合だけ、新しい形式で使わない項目を空にする。形式を変えない編集では表示していない既存の項目も保持する。 */
  function keepsPlace(field: "venue" | "participationInfo") {
    return placeFields.includes(field) || (initial !== undefined && format === initial.format);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    setError(null);
    setFieldErrors({});
    focusedError.update();
    setBusy(true);
    try {
      const content = {
        title,
        description,
        startsAt: dateTimeValue(startsAt, initial?.startsAt) ?? "",
        endsAt: dateTimeValue(endsAt, initial?.endsAt),
        format,
        venue: keepsPlace("venue") ? optionalText(venue) : null,
        participationInfo: keepsPlace("participationInfo") ? optionalText(participationInfo) : null,
        externalUrl: optionalText(externalUrl.trim()),
      };
      const result = mode === "create"
        ? await sendMutation("/api/v1/events", content, pending)
        : mode === "edit"
          ? await sendMutation(`/api/v1/events/${encodeURIComponent(props.eventId)}/revisions`,
            { expectedVersion: props.expectedVersion, content }, pending)
          : await sendMutation(requestMutationPath(mode, props.requestId),
            { expectedVersion: props.expectedVersion, content }, pending, mode === "modify" ? "PATCH" : "POST");
      // 即時公開は公開詳細（EV-02）、それ以外は本人一覧の詳細（EV-04）または申請詳細（EV-05）へ移る（画面遷移設計書 §2）。
      let destination: string;
      const position = new URLSearchParams(listPosition);
      if (result.resource.type === "event") {
        destination = result.state === "public"
          ? `/events/${encodeURIComponent(result.resource.id)}`
          : myEventHref({ eventId: result.resource.id }, position);
      } else {
        const eventId = mode === "create" ? await requestEventId(result.resource.id) : props.eventId;
        if (eventId === null) {
          setCompleted("審査に提出しました。申請の状態は「自分のイベント」で確認できます。");
          return;
        }
        destination = myEventHref({ eventId, requestId: result.resource.id }, position);
      }
      router.replace(destination);
      router.refresh();
    } catch (reason) {
      if (reason instanceof SubmitError) {
        const first = (Object.keys(fieldIds) as FieldName[]).find((name) => reason.fields[name]);
        focusField.current = first ?? null;
        setFieldErrors(reason.fields);
        focusedError.update(first && fieldIds[first], first && reason.fields[first]);
        setError(first ? "入力内容を確認してください。" : reason.message);
      } else {
        setError("処理に失敗しました。");
      }
    } finally {
      setBusy(false);
    }
  }

  function describedBy(name: FieldName, help: string, extra?: string) {
    return [help, extra, fieldErrors[name] ? `event-${name}-error` : undefined].filter(Boolean).join(" ");
  }

  function errorFor(name: FieldName) {
    return fieldErrors[name] ? <FieldError id={`event-${name}-error`}>{fieldErrors[name]}</FieldError> : null;
  }

  const steps = flowSteps({ mode, submission, kind, hidden });
  return (
    <>
      <p className={styles.lead}>{leadText(mode, submission, hidden)}</p>
      <div className={formStyles.layout}>
        <form ref={form} className={formStyles.form} method="post" onSubmit={submit} aria-busy={busy}
          // 編集では、「戻る」で開いたときに古い内容を復元させない（use-early-input.ts）。
          autoComplete={initial ? "off" : undefined}>
          {error ? (
            <p key={focusedError.attempt} className={formStyles.formError} role="alert">
              {error}
              {focusedError.message ? <VisuallyHidden>{focusedError.message}</VisuallyHidden> : null}
            </p>
          ) : null}
          {needsDateCorrection ? (
            <p className={styles.dateWarning} role="alert">
              開始日が過ぎています。開始日を今日以降に修正するまで、この申請は審査されません。
            </p>
          ) : null}
          {completed ? (
            <div className={styles.completed} role="status"><p>{completed}</p></div>
          ) : null}

          <Field>
            <FieldLabel htmlFor="event-title" required>タイトル</FieldLabel>
            <TextInput id="event-title" name="title" value={title} required readOnly={locked}
              aria-invalid={fieldErrors.title ? true : undefined} aria-describedby={describedBy("title", "event-title-help")}
              onChange={(event) => setTitle(event.target.value)} />
            <FieldHint id="event-title-help">100文字まで</FieldHint>
            {errorFor("title")}
          </Field>
          <Field>
            <FieldLabel htmlFor="event-description" required>概要</FieldLabel>
            <TextArea id="event-description" name="description" value={description} required rows={8} readOnly={locked}
              aria-invalid={fieldErrors.description ? true : undefined}
              aria-describedby={describedBy("description", "event-description-help")}
              onChange={(event) => setDescription(event.target.value)} />
            <FieldHint id="event-description-help">プレーンテキストで10,000文字まで</FieldHint>
            {errorFor("description")}
          </Field>
          <div className={styles.dateRow}>
            <Field>
              <FieldLabel htmlFor="event-starts-at" required>開始日時</FieldLabel>
              <TextInput id="event-starts-at" name="startsAt" type="datetime-local" value={startsAt} required readOnly={locked}
                min={minStartsAt}
                aria-invalid={fieldErrors.startsAt || startDateOverdue ? true : undefined}
                aria-describedby={describedBy("startsAt", "event-starts-at-help",
                  startDateOverdue && !fieldErrors.startsAt ? "event-starts-at-correction" : undefined)}
                onChange={(event) => setStartsAt(event.target.value)} />
              <FieldHint id="event-starts-at-help">
                日本時間{minStartsAt ? "。開始日は今日以降（今日の開始時刻を過ぎていても登録できます）" : ""}
              </FieldHint>
              {fieldErrors.startsAt ? errorFor("startsAt") : startDateOverdue ? (
                <FieldError id="event-starts-at-correction">開始日は今日以降の日付にしてください。</FieldError>
              ) : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="event-ends-at" optional>終了日時</FieldLabel>
              {/* min は付けない。ブラウザーの検査で送信が止まると、開始との前後関係の誤りを欄の下に示せない（§9.12）。 */}
              <TextInput id="event-ends-at" name="endsAt" type="datetime-local" value={endsAt} readOnly={locked}
                aria-invalid={fieldErrors.endsAt ? true : undefined} aria-describedby={describedBy("endsAt", "event-ends-at-help")}
                onChange={(event) => setEndsAt(event.target.value)} />
              <FieldHint id="event-ends-at-help">日本時間。開始日時より後。未入力の場合は開始日の翌日0時に終了します</FieldHint>
              {errorFor("endsAt")}
            </Field>
          </div>
          <div>
            <ChoiceChips name="event-format" legend="開催形式" required value={format} options={formatOptions}
              disabled={locked} onChange={(value) => setFormat(value as EventFormat)}
              aria-describedby={fieldErrors.format ? "event-format-error" : undefined} />
            {errorFor("format")}
          </div>
          {placeFields.includes("venue") ? (
            <Field>
              <FieldLabel htmlFor="event-venue" required>開催場所</FieldLabel>
              <TextArea id="event-venue" name="venue" className={styles.shortTextarea} value={venue} required rows={2} readOnly={locked}
                aria-invalid={fieldErrors.venue ? true : undefined} aria-describedby={describedBy("venue", "event-venue-help")}
                onChange={(event) => setVenue(event.target.value)} />
              <FieldHint id="event-venue-help">2,000文字まで</FieldHint>
              {errorFor("venue")}
            </Field>
          ) : null}
          {placeFields.includes("participationInfo") ? (
            <Field>
              <FieldLabel htmlFor="event-participation" required>参加方法</FieldLabel>
              <TextArea id="event-participation" name="participationInfo" className={styles.shortTextarea} value={participationInfo}
                required rows={3} readOnly={locked} aria-invalid={fieldErrors.participationInfo ? true : undefined}
                aria-describedby={describedBy("participationInfo", "event-participation-help")}
                onChange={(event) => setParticipationInfo(event.target.value)} />
              <FieldHint id="event-participation-help">オンラインでの参加方法など。2,000文字まで</FieldHint>
              {errorFor("participationInfo")}
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor="event-external-url" optional>外部URL</FieldLabel>
            {/* type="url" にしない。ブラウザーの形式の検査で送信が止まると、終了日時・外部URLの誤りを欄の下に示せない（§9.12）。形式はサーバーで検査する。 */}
            <TextInput id="event-external-url" name="externalUrl" type="text" inputMode="url" value={externalUrl} readOnly={locked}
              aria-invalid={fieldErrors.externalUrl ? true : undefined}
              aria-describedby={describedBy("externalUrl", "event-external-url-help")}
              onChange={(event) => setExternalUrl(event.target.value)} />
            <FieldHint id="event-external-url-help">申込先など。http:// または https:// で始まるURL</FieldHint>
            {errorFor("externalUrl")}
          </Field>

          <div className={formStyles.actions}>
            {completed ? (
              <Link className={buttonClassName({ variant: "secondary" })} href={myEventsHref}>自分のイベントへ</Link>
            ) : (
              <>
                <Button type="submit" pill pending={busy}>
                  {busy ? "処理中…"
                    : mode === "modify" ? "修正を保存する" : mode === "resubmit" ? "再申請する" : submitLabels[submission]}
                </Button>
                <Link className={buttonClassName({ variant: "quiet" })} href={cancelHref}>キャンセル</Link>
              </>
            )}
          </div>
        </form>

        <aside className={formStyles.tips} aria-labelledby="event-flow">
          <h2 id="event-flow" className={formStyles.tipsTitle}>{mode === "create" ? "公開までの流れ" : "保存した後の流れ"}</h2>
          <ol className={noticeFormStyles.steps}>
            {steps.map((step) => <li key={step}>{step}</li>)}
          </ol>
          <p className={formStyles.tipsNote}>
            {submission === "review" ? "申請" : "公開"}の状況は<Link href={myEventsHref}>自分のイベント</Link>で確認できます。画像は添付できません。
          </p>
        </aside>
      </div>
    </>
  );
}
