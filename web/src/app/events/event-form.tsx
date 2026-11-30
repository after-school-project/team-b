"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import type { EventContent } from "@/events/event-detail";
import { requiredPlaceFields, type EventFormat } from "@/events/event-format";
import { formatLabels } from "./labels";
import { myEventHref } from "./my-event-links";
import styles from "./event-form.module.css";

type FieldName = "title" | "description" | "startsAt" | "endsAt" | "format" | "venue" | "participationInfo" | "externalUrl";
type FieldErrors = Partial<Record<FieldName, string>>;
type ApiEnvelope<T> = {
  data?: T;
  error?: { code?: string; message?: string; fields?: { path: string; message: string }[] };
};
type MutationResult = { resource: { type: "event" | "event_request"; id: string }; state: string };
type PendingMutation = { path: string; body: string; key: string };

class SubmitError extends Error {
  constructor(message: string, readonly fields: FieldErrors = {}) {
    super(message);
  }
}

const fieldNames = new Set<string>(["title", "description", "startsAt", "endsAt", "format", "venue", "participationInfo", "externalUrl"]);

/** 再送キーは同じ宛先・同じ本文の再試行だけで使い回し、入力を変えたら新しいキーにする（API設計書 §3）。 */
async function sendMutation(path: string, value: unknown, pending: { current: PendingMutation | null }): Promise<MutationResult> {
  const body = JSON.stringify(value);
  const previous = pending.current;
  const key = previous?.path === path && previous.body === body ? previous.key : crypto.randomUUID();
  pending.current = { path, body, key };
  let response: Response;
  let result: ApiEnvelope<MutationResult>;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body,
    });
    result = await response.json();
  } catch {
    throw new SubmitError("通信に失敗しました。時間をおいて再試行してください。");
  }
  if (!response.ok || !result.data) {
    const fields: FieldErrors = {};
    for (const field of result.error?.fields ?? []) {
      const name = field.path.replace(/^content\./, "");
      if (fieldNames.has(name)) fields[name as FieldName] ??= field.message;
    }
    throw new SubmitError(result.error?.message ?? "処理に失敗しました。時間をおいて再試行してください。", fields);
  }
  return result.data;
}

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

const submitLabels: Record<Submission, string> = {
  publish: "公開する",
  review: "審査に提出する",
  hidden: "編集を保存する",
};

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
);

export function EventForm(props: FormProps) {
  const router = useRouter();
  const { mode, submission, cancelHref, listPosition } = props;
  const initial = mode === "edit" ? props.initialContent : undefined;
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [format, setFormat] = useState<EventFormat>(initial?.format ?? "in_person");
  const [startsAt, setStartsAt] = useState(toJstInput(initial?.startsAt));
  const [endsAt, setEndsAt] = useState(toJstInput(initial?.endsAt));
  const [venue, setVenue] = useState(initial?.venue ?? "");
  const [participationInfo, setParticipationInfo] = useState(initial?.participationInfo ?? "");
  const [externalUrl, setExternalUrl] = useState(initial?.externalUrl ?? "");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState<string | null>(null);
  const pending = useRef<PendingMutation | null>(null);
  const placeFields: readonly string[] = requiredPlaceFields[format];
  const locked = busy || completed !== null;
  const hidden = mode === "edit" && props.hidden;

  /** 開催形式を変えた場合だけ、新しい形式で使わない項目を空にする。形式を変えない編集では表示していない既存の項目も保持する。 */
  function keepsPlace(field: "venue" | "participationInfo") {
    return placeFields.includes(field) || (initial !== undefined && format === initial.format);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    setError(null);
    setFieldErrors({});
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
        : await sendMutation(`/api/v1/events/${encodeURIComponent(props.eventId)}/revisions`,
          { expectedVersion: props.expectedVersion, content }, pending);
      // 即時公開は公開詳細（EV-02）、それ以外は本人一覧の詳細（EV-04）または申請詳細（EV-05）へ移る（画面遷移設計書 §2）。
      let destination: string;
      const position = new URLSearchParams(listPosition);
      if (result.resource.type === "event") {
        destination = result.state === "public"
          ? `/events/${encodeURIComponent(result.resource.id)}`
          : myEventHref({ eventId: result.resource.id }, position);
      } else {
        const eventId = mode === "edit" ? props.eventId : await requestEventId(result.resource.id);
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
        setFieldErrors(reason.fields);
        setError(reason.message);
      } else {
        setError("処理に失敗しました。");
      }
    } finally {
      setBusy(false);
    }
  }

  function describedBy(name: FieldName, help?: string) {
    return [help, fieldErrors[name] ? `event-${name}-error` : undefined].filter(Boolean).join(" ") || undefined;
  }

  function errorFor(name: FieldName) {
    return fieldErrors[name]
      ? <p id={`event-${name}-error`} className={styles.fieldError}>{fieldErrors[name]}</p>
      : null;
  }

  const heading = mode === "create" ? "イベントを作成" : "イベントを編集";
  const lead = submission === "publish"
    ? "保存すると、すぐに利用者へ公開されます。"
    : submission === "hidden"
      ? "保存すると公開内容が更新されますが、管理者による非表示は続きます。"
      : mode === "create"
        ? "内容は審査に提出され、管理者に承認されると公開されます。"
        : hidden
          ? "編集内容は審査に提出され、承認後に公開内容へ反映されます。管理者による非表示は続きます。"
          : "編集内容は審査に提出され、承認後に公開内容へ反映されます。審査中は現在の公開内容が表示されます。";

  return (
    <>
      <header className={styles.header}>
        <h1 className={styles.title}>{heading}</h1>
        <p className={styles.lead}>{lead}</p>
      </header>
      {completed ? (
        <div className={styles.completed} role="status">
          <p>{completed}</p>
          <div className={styles.actions}>
            <Link className={styles.secondaryButton} href="/me/events">自分のイベントへ</Link>
          </div>
        </div>
      ) : null}
      <form className={styles.form} onSubmit={submit}>
        {error ? <p className={styles.formError} role="alert">{error}</p> : null}
        <div className={styles.field}>
          <label className={styles.label} htmlFor="event-title">タイトル<span className={styles.required}>必須</span></label>
          <input id="event-title" className={styles.input} value={title} required readOnly={locked}
            aria-invalid={fieldErrors.title ? true : undefined} aria-describedby={describedBy("title", "event-title-help")}
            onChange={(event) => setTitle(event.target.value)} />
          <p id="event-title-help" className={styles.help}>100文字まで</p>
          {errorFor("title")}
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="event-description">概要<span className={styles.required}>必須</span></label>
          <textarea id="event-description" className={styles.textarea} value={description} required rows={8} readOnly={locked}
            aria-invalid={fieldErrors.description ? true : undefined}
            aria-describedby={describedBy("description", "event-description-help")}
            onChange={(event) => setDescription(event.target.value)} />
          <p id="event-description-help" className={styles.help}>プレーンテキストで10,000文字まで</p>
          {errorFor("description")}
        </div>
        <div className={styles.dates}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="event-starts-at">開始日時<span className={styles.required}>必須</span></label>
            <input id="event-starts-at" className={styles.input} type="datetime-local" value={startsAt} required readOnly={locked}
              min={mode === "create" ? props.minStartsAt : undefined}
              aria-invalid={fieldErrors.startsAt ? true : undefined} aria-describedby={describedBy("startsAt", "event-starts-at-help")}
              onChange={(event) => setStartsAt(event.target.value)} />
            <p id="event-starts-at-help" className={styles.help}>
              日本時間{mode === "create" ? "。開始日は今日以降（今日の開始時刻を過ぎていても登録できます）" : ""}
            </p>
            {errorFor("startsAt")}
          </div>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="event-ends-at">終了日時<span className={styles.optional}>任意</span></label>
            <input id="event-ends-at" className={styles.input} type="datetime-local" value={endsAt} readOnly={locked}
              min={startsAt || undefined}
              aria-invalid={fieldErrors.endsAt ? true : undefined} aria-describedby={describedBy("endsAt", "event-ends-at-help")}
              onChange={(event) => setEndsAt(event.target.value)} />
            <p id="event-ends-at-help" className={styles.help}>日本時間。開始日時より後。未入力の場合は開始日の翌日0時に終了します</p>
            {errorFor("endsAt")}
          </div>
        </div>
        <fieldset className={styles.fieldset} aria-describedby={fieldErrors.format ? "event-format-error" : undefined}>
          <legend className={styles.label}>開催形式<span className={styles.required}>必須</span></legend>
          <div className={styles.choices}>
            {(Object.keys(formatLabels) as EventFormat[]).map((value) => (
              <label key={value} className={styles.choice}>
                <input type="radio" name="event-format" value={value} checked={format === value} disabled={locked}
                  onChange={() => setFormat(value)} />
                {formatLabels[value]}
              </label>
            ))}
          </div>
          {errorFor("format")}
        </fieldset>
        {placeFields.includes("venue") ? (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="event-venue">開催場所<span className={styles.required}>必須</span></label>
            <textarea id="event-venue" className={styles.shortTextarea} value={venue} required rows={2} readOnly={locked}
              aria-invalid={fieldErrors.venue ? true : undefined} aria-describedby={describedBy("venue", "event-venue-help")}
              onChange={(event) => setVenue(event.target.value)} />
            <p id="event-venue-help" className={styles.help}>2,000文字まで</p>
            {errorFor("venue")}
          </div>
        ) : null}
        {placeFields.includes("participationInfo") ? (
          <div className={styles.field}>
            <label className={styles.label} htmlFor="event-participation">参加方法<span className={styles.required}>必須</span></label>
            <textarea id="event-participation" className={styles.shortTextarea} value={participationInfo} required rows={3}
              readOnly={locked} aria-invalid={fieldErrors.participationInfo ? true : undefined}
              aria-describedby={describedBy("participationInfo", "event-participation-help")}
              onChange={(event) => setParticipationInfo(event.target.value)} />
            <p id="event-participation-help" className={styles.help}>オンラインでの参加方法など。2,000文字まで</p>
            {errorFor("participationInfo")}
          </div>
        ) : null}
        <div className={styles.field}>
          <label className={styles.label} htmlFor="event-external-url">外部URL<span className={styles.optional}>任意</span></label>
          <input id="event-external-url" className={styles.input} type="url" inputMode="url" value={externalUrl} readOnly={locked}
            aria-invalid={fieldErrors.externalUrl ? true : undefined}
            aria-describedby={describedBy("externalUrl", "event-external-url-help")}
            onChange={(event) => setExternalUrl(event.target.value)} />
          <p id="event-external-url-help" className={styles.help}>申込先など。http:// または https:// で始まるURL</p>
          {errorFor("externalUrl")}
        </div>
        {completed ? null : (
          <div className={styles.actions}>
            <button className={styles.primaryButton} type="submit" disabled={busy}>
              {busy ? "処理中…" : submitLabels[submission]}
            </button>
            <Link className={styles.textButton} href={cancelHref}>キャンセル</Link>
          </div>
        )}
      </form>
    </>
  );
}
