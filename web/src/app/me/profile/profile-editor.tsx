"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, EyeIcon, EyeOffIcon } from "@/components/icons/Icons";
import {
  Button, Card, cardClassName, Field, FieldError, FieldHint, fieldClassName, FieldLabel, FieldLegend,
  SectionHeading, StatusBadge, TextArea, TextInput, VisuallyHidden,
} from "@/components/ui";
import type { MyProfile } from "@/profile/my-profile";
import { cx } from "@/components/ui/cx";
import { countCharacters, displayNameMaxLength, optionalFieldLimits } from "@/profile/limits";
import styles from "./page.module.css";
import { ProfileStatus } from "./profile-status";
import { latestPublicInfo, saveOutcome, type SaveOutcome, type SavedFieldError } from "./save-outcome";

type FieldName = "bio" | "occupation" | "interests";
type Visibility = "members" | "self";
type OptionalFieldState = { value: string; visibility: Visibility };
type FormState = {
  displayName: string;
  searchOptIn: boolean;
  optionalFields: Record<FieldName, OptionalFieldState>;
};
type FieldErrors = Partial<Record<"displayName" | FieldName, string>>;
type FormNotice = { message: string; reload?: boolean } | null;
/** 表示に戻ったときの結果の案内。`saved` は保存できたことを示す（チェックの印を付ける）。 */
type ResultStatus = { message: string; saved: boolean } | null;

const optionalFieldOrder: readonly FieldName[] = ["bio", "occupation", "interests"];
const optionalFieldLabels: Record<FieldName, string> = { bio: "自己紹介", occupation: "職種", interests: "関心分野" };
const visibilityLabels: Record<Visibility, string> = { members: "ログインした利用者に公開", self: "自分だけ" };
const baseRoleLabels: Record<MyProfile["baseRole"], string> = { student: "在校生", alumni: "卒業生", staff: "学校職員" };
const conflictMessage = "内容が更新されています。最新の内容を確認してください。";
const failureMessage = "保存できませんでした。時間をおいてもう一度お試しください。";
const unconfirmedMessage =
  "保存できたか確認できませんでした。内容を変えずにもう一度「保存する」を押すと、同じ保存として確認します。";
const latestShownMessage = "保存できたか確認できなかったため、保存されている最新の内容を表示しています。";
const latestFailedMessage = "保存されている内容を確認できませんでした。最新の内容を読み込んでください。";
const stillUnconfirmedMessage =
  "保存の結果をまだ確認できないため、編集を終えられません。送った内容のまま「保存する」を押すと、同じ保存として結果を確認します。保存しない場合は、最新の内容を読み込んでください。";

function initialState(profile: MyProfile): FormState {
  const field = (name: FieldName): OptionalFieldState => ({
    value: profile.fields.optionalFields[name]?.value ?? "",
    visibility: profile.fields.optionalFields[name]?.visibility ?? "self",
  });
  return {
    displayName: profile.fields.displayName,
    searchOptIn: profile.searchOptIn,
    optionalFields: { bio: field("bio"), occupation: field("occupation"), interests: field("interests") },
  };
}

function validate(form: FormState): FieldErrors {
  const errors: FieldErrors = {};
  const name = form.displayName.trim();
  if (!name) errors.displayName = "公開表示名を入力してください。";
  else if (countCharacters(name) > displayNameMaxLength) {
    errors.displayName = `公開表示名は${displayNameMaxLength}文字以内で入力してください。`;
  } else if (/[\r\n]/.test(name)) errors.displayName = "公開表示名に改行は使えません。";
  for (const field of optionalFieldOrder) {
    const limit = optionalFieldLimits[field];
    if (countCharacters(form.optionalFields[field].value) > limit) {
      errors[field] = `${optionalFieldLabels[field]}は${limit}文字以内で入力してください。`;
    }
  }
  return errors;
}

/** 422 の項目エラーの表示文言。 */
const fieldErrorMessages: Record<SavedFieldError, string> = {
  displayName: "公開表示名を確認してください。",
  bio: "自己紹介を確認してください。",
  occupation: "職種を確認してください。",
  interests: "関心分野を確認してください。",
};

/** 任意項目の公開範囲。文字とアイコンで示す。 */
function VisibilityTag({ visibility }: { visibility: Visibility }) {
  const Icon = visibility === "members" ? EyeIcon : EyeOffIcon;
  return <span className={styles.visibilityTag}><Icon size={16} />{visibilityLabels[visibility]}</span>;
}

/**
 * マイプロフィール・編集（GE-02、docs/DESIGN.md §9.7）。
 * 開いたときは保存されている公開情報と公開範囲を表示し、「編集する」で同じ場所を編集フォームに切り替える。
 * 保存すると表示に戻って結果を表示し、キャンセルすると変更を捨てて表示に戻る（保存後も同じ画面に残る）。
 * 保存の送信・競合・再送の扱いは変えない。保存に失敗したときは、編集フォームのまま入力を保つ。
 */
export function ProfileEditor({ profile }: { profile: MyProfile }) {
  const router = useRouter();
  const formId = useId();
  /** 保存されている公開情報。保存に成功したら、送った内容に置き換える。 */
  const [saved, setSaved] = useState<FormState>(() => initialState(profile));
  const [form, setForm] = useState<FormState>(saved);
  const [editing, setEditing] = useState(false);
  const [version, setVersion] = useState(profile.version);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<FormNotice>(null);
  const [result, setResult] = useState<ResultStatus>(null);
  const [saving, setSaving] = useState(false);
  /** 編集をやめる前に、保存されている内容を取得し直している。 */
  const [checking, setChecking] = useState(false);
  /**
   * 保存できたか確認できない送信を、送信内容（前提の版番号を含む）ごとに、再送キーと前提の版番号とともに保つ。
   * 同じ内容で送り直すときは、その内容の再送キーを使い、確定済みの結果を受け取る（二重に保存しない）。
   * 別の内容で送っても消さない（先の送信がまだ確定し得るため）。消すのは、保存が確定したときと、版が進んだと分かったとき
   * （この版を前提にした送信は、もう確定しない）だけにする。
   */
  const unconfirmed = useRef(new Map<string, { key: string; version: number }>());
  /** 画面の公開情報と版番号が、保存されている状態と食い違っている可能性がある（確認できない送信・409 のあと）。 */
  const mayBeStale = useRef(false);

  // 表示と編集を切り替えたあとのフォーカス先。編集を始めたらフォームの見出し、終えたら「編集する」。
  const focusAfterSwitch = useRef<"form" | "edit" | null>(null);
  const formTitle = useRef<HTMLHeadingElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusAfterSwitch.current === "form") formTitle.current?.focus();
    if (focusAfterSwitch.current === "edit") editButton.current?.focus();
    focusAfterSwitch.current = null;
  }, [editing]);

  function startEditing() {
    setForm(saved);
    setErrors({});
    setNotice(null);
    setResult(null);
    focusAfterSwitch.current = "form";
    setEditing(true);
  }

  function backToDisplay() {
    setErrors({});
    setNotice(null);
    focusAfterSwitch.current = "edit";
    setEditing(false);
  }

  /**
   * 変更を捨てて表示に戻る。保存できたか確認できない送信や 409 のあとは、サーバーでは別の版が確定している場合があるため、
   * 保存されている内容と版番号を取得し直してから戻る（古い版番号のまま次の保存を送ると 409 になる）。
   * - 取得できなければ、編集フォームのまま最新の内容を読み込む導線を出す。
   * - 確認できない送信があり、取得した版がその送信の前提の版のままなら、その送信はまだ確定し得る（サーバーで処理中など）。
   *   表示に戻ると古い内容のまま残るため、編集フォームにとどまり、同じ再送キーで結果を確認できるようにする。
   */
  async function cancel() {
    if (saving || checking) return;
    if (!mayBeStale.current) {
      backToDisplay();
      return;
    }
    setChecking(true);
    setNotice(null);
    try {
      let latest = null;
      try {
        const response = await fetch("/api/v1/me/profile", { headers: { Accept: "application/json" }, cache: "no-store" });
        latest = response.ok ? latestPublicInfo(await response.json().catch(() => null)) : null;
      } catch {
        latest = null;
      }
      if (!latest) {
        setNotice({ message: latestFailedMessage, reload: true });
        return;
      }
      if ([...unconfirmed.current.values()].some((sent) => latest.version <= sent.version)) {
        setNotice({ message: stillUnconfirmedMessage, reload: true });
        return;
      }
      unconfirmed.current.clear();
      mayBeStale.current = false;
      setVersion(latest.version);
      setSaved({ displayName: latest.displayName, searchOptIn: latest.searchOptIn, optionalFields: latest.optionalFields });
      setResult({ message: latestShownMessage, saved: false });
      backToDisplay();
      // 共通ナビの表示名と公開状態・審査状況も最新にする。
      router.refresh();
    } finally {
      setChecking(false);
    }
  }

  function updateField(field: FieldName, change: Partial<OptionalFieldState>) {
    setForm((current) => ({
      ...current,
      optionalFields: { ...current.optionalFields, [field]: { ...current.optionalFields[field], ...change } },
    }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) {
      setNotice({ message: "入力内容を確認してください。" });
      return;
    }

    const submitted: FormState = { ...form, displayName: form.displayName.trim() };
    const body = JSON.stringify({
      expectedVersion: version,
      displayName: submitted.displayName,
      searchOptIn: submitted.searchOptIn,
      optionalFields: Object.fromEntries(optionalFieldOrder.map((field) => [field, submitted.optionalFields[field]])),
    });
    const key = unconfirmed.current.get(body)?.key ?? crypto.randomUUID();
    const sentVersion = version;
    setSaving(true);
    setNotice(null);
    try {
      let outcome: SaveOutcome;
      try {
        const response = await fetch("/api/v1/me/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          body,
        });
        outcome = saveOutcome(response.status, await response.json().catch(() => null));
      } catch {
        // 送信できたか分からない（通信の途中切断を含む）。
        outcome = { kind: "unconfirmed" };
      }

      // 保存されたか確認できない間は、同じ内容なら同じ再送キーで送り直せるように送信内容を保つ。
      // 保存の確定と 409（版が進んだ）では、確認できない送信はもう確定しないため消す。
      if (outcome.kind === "unconfirmed") unconfirmed.current.set(body, { key, version: sentVersion });
      if (outcome.kind === "saved" || outcome.kind === "conflict") unconfirmed.current.clear();
      if (outcome.kind === "unconfirmed" || outcome.kind === "conflict") mayBeStale.current = true;
      if (outcome.kind === "saved") mayBeStale.current = false;
      switch (outcome.kind) {
        case "saved":
          setVersion(outcome.version);
          setSaved(submitted);
          setResult({
            message: outcome.state === "hidden"
              ? "プロフィールを保存しました。再公開の申請として審査されます。"
              : "プロフィールを保存しました。",
            saved: true,
          });
          focusAfterSwitch.current = "edit";
          setEditing(false);
          // 共通ナビの表示名と審査状況を最新にする。
          router.refresh();
          break;
        case "unconfirmed":
          setNotice({ message: unconfirmedMessage });
          break;
        case "conflict":
          setNotice({ message: conflictMessage, reload: true });
          break;
        case "invalid":
          setErrors(Object.fromEntries(outcome.fields.map((field) => [field, fieldErrorMessages[field]])));
          setNotice({ message: "入力内容を確認してください。" });
          break;
        case "unauthorized":
          setNotice({ message: "ログイン状態を確認できませんでした。再読み込みしてください。", reload: true });
          break;
        case "failed":
          setNotice({ message: failureMessage });
          break;
      }
    } finally {
      setSaving(false);
    }
  }

  const describedBy = (field: string, ...ids: Array<string | false>) =>
    [...ids, errors[field as keyof FieldErrors] ? `${formId}-${field}-error` : false].filter(Boolean).join(" ") || undefined;
  const hidden = profile.profileState === "hidden";

  return (
    <>
      <ProfileStatus profile={profile} headingId={`${formId}-state`} />

      <Card as="section" stack aria-labelledby={`${formId}-affiliation`}>
        <SectionHeading id={`${formId}-affiliation`}>所属</SectionHeading>
        <p className={styles.help}>所属・学科・年度は学校が管理しています。この画面では変更できません。</p>
        <dl className={styles.details}>
          <div>
            <dt>所属</dt>
            <dd>
              {baseRoleLabels[profile.baseRole]}
              {profile.isGraduating ? <StatusBadge tone="info">卒業予定</StatusBadge> : null}
            </dd>
          </div>
          <div>
            <dt>学科</dt>
            <dd>{profile.fields.department ?? "未設定"}</dd>
          </div>
          <div>
            <dt>入学年度</dt>
            <dd>{profile.fields.entryYear ?? "未設定"}</dd>
          </div>
          <div>
            <dt>卒業年度</dt>
            <dd>{profile.fields.graduationYear ?? "未設定"}</dd>
          </div>
        </dl>
      </Card>

      <div className={styles.publicArea}>
        {/* 保存の結果。表示と編集を切り替えても残る場所に置き、読み上げる。 */}
        <p className={cx(styles.status, result && !result.saved && styles.statusInfo)} role="status" aria-live="polite">
          {result ? <>{result.saved ? <CheckIcon size={18} /> : null}{result.message}</> : null}
        </p>

        {editing ? (
          <form className={cardClassName({ stack: true })} onSubmit={onSubmit} noValidate aria-labelledby={`${formId}-form`}>
            <SectionHeading id={`${formId}-form`} ref={formTitle} tabIndex={-1} className={styles.formTitle}>
              公開情報の編集
            </SectionHeading>
            {notice ? (
              <div className={styles.formError} role="alert">
                <p>{notice.message}</p>
                {notice.reload ? (
                  <Button type="button" variant="secondary" wide onClick={() => window.location.reload()}>
                    最新の内容を読み込む
                  </Button>
                ) : null}
              </div>
            ) : null}

            <Field relaxed>
              <FieldLabel htmlFor={`${formId}-displayName`} required>
                公開表示名
              </FieldLabel>
              <TextInput
                id={`${formId}-displayName`}
                value={form.displayName}
                onChange={(event) => setForm((current) => ({ ...current, displayName: event.target.value }))}
                aria-invalid={errors.displayName ? true : undefined}
                aria-describedby={describedBy("displayName", `${formId}-displayName-help`)}
                autoComplete="nickname"
              />
              <FieldHint id={`${formId}-displayName-help`}>
                ほかの利用者に常に表示されます。{displayNameMaxLength}文字以内（{countCharacters(form.displayName.trim())}文字）
              </FieldHint>
              {errors.displayName ? (
                <FieldError id={`${formId}-displayName-error`}>{errors.displayName}</FieldError>
              ) : null}
            </Field>

            {optionalFieldOrder.map((field) => {
              const inputId = `${formId}-${field}`;
              const state = form.optionalFields[field];
              const limit = optionalFieldLimits[field];
              return (
                <fieldset key={field} className={fieldClassName({ relaxed: true, className: styles.fieldGroup })}>
                  <FieldLegend optional>{optionalFieldLabels[field]}</FieldLegend>
                  <label className={styles.hiddenLabel} htmlFor={inputId}>
                    <VisuallyHidden>{optionalFieldLabels[field]}の内容</VisuallyHidden>
                  </label>
                  {field === "bio" ? (
                    <TextArea
                      id={inputId}
                      value={state.value}
                      rows={5}
                      onChange={(event) => updateField(field, { value: event.target.value })}
                      aria-invalid={errors[field] ? true : undefined}
                      aria-describedby={describedBy(field, `${inputId}-count`)}
                    />
                  ) : (
                    <TextInput
                      id={inputId}
                      value={state.value}
                      onChange={(event) => updateField(field, { value: event.target.value })}
                      aria-invalid={errors[field] ? true : undefined}
                      aria-describedby={describedBy(field, `${inputId}-count`)}
                    />
                  )}
                  <FieldHint id={`${inputId}-count`}>{limit}文字以内（{countCharacters(state.value)}文字）</FieldHint>
                  {errors[field] ? <FieldError id={`${inputId}-error`}>{errors[field]}</FieldError> : null}
                  <div className={styles.visibility} role="radiogroup" aria-label={`${optionalFieldLabels[field]}の公開範囲`}>
                    <span className={styles.visibilityLabel} aria-hidden="true">公開範囲</span>
                    {(["members", "self"] as const).map((option) => (
                      <label key={option} className={styles.radio}>
                        <input
                          type="radio"
                          name={`${inputId}-visibility`}
                          value={option}
                          checked={state.visibility === option}
                          onChange={() => updateField(field, { visibility: option })}
                        />
                        {visibilityLabels[option]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}

            <Field relaxed>
              <label className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={form.searchOptIn}
                  onChange={(event) => setForm((current) => ({ ...current, searchOptIn: event.target.checked }))}
                  aria-describedby={`${formId}-search-help`}
                />
                卒業生検索に掲載する
              </label>
              <FieldHint id={`${formId}-search-help`}>
                掲載されるのは、プロフィールが公開中の卒業生と卒業予定の在校生です。公開範囲が「自分だけ」の項目は検索に使われません。
              </FieldHint>
            </Field>

            <div className={styles.actions}>
              <Button type="submit" wide pill pending={saving} disabled={checking}>
                {saving ? "保存中…" : "保存する"}
              </Button>
              {/* 確認中も押した場所にフォーカスを保つため、無効にせず aria-disabled にする（押しても cancel で止める）。 */}
              <Button type="button" variant="secondary" pill disabled={saving} aria-disabled={checking || undefined} onClick={cancel}>
                {checking ? "確認中…" : "キャンセル"}
              </Button>
            </div>
          </form>
        ) : (
          <Card as="section" stack aria-labelledby={`${formId}-public`}>
            <div className={styles.cardHead}>
              <SectionHeading id={`${formId}-public`}>公開情報</SectionHeading>
              <Button ref={editButton} type="button" variant="secondary" compact pill onClick={startEditing}>
                編集する
              </Button>
            </div>
            <p className={styles.help}>
              {hidden ? "再公開されると、" : ""}ほかの利用者に表示されるのは、公開表示名と「ログインした利用者に公開」の項目です。
              <Link className={styles.inlineLink} href={`/users/${encodeURIComponent(profile.userId)}`}>
                ほかの利用者からの見え方を確認
              </Link>
            </p>
            <dl className={styles.details}>
              <div>
                <dt>公開表示名</dt>
                <dd className={styles.value}>{saved.displayName}</dd>
              </div>
              {optionalFieldOrder.map((field) => {
                const { value, visibility } = saved.optionalFields[field];
                const filled = value.trim() !== "";
                return (
                  <div key={field}>
                    <dt>{optionalFieldLabels[field]}</dt>
                    <dd className={styles.stack}>
                      {filled
                        ? <span className={field === "bio" ? styles.bioText : styles.value}>{value}</span>
                        : <span className={styles.empty}>未入力</span>}
                      {/* 未入力でも、保存されている公開範囲を示す（入力したときの公開範囲になる）。 */}
                      <VisibilityTag visibility={visibility} />
                    </dd>
                  </div>
                );
              })}
              <div>
                <dt>卒業生検索</dt>
                <dd>{saved.searchOptIn ? "掲載する" : "掲載しない"}</dd>
              </div>
            </dl>
          </Card>
        )}
      </div>
    </>
  );
}
