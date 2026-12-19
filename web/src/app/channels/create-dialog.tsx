"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { channelDescriptionMaxLength, channelNameMaxLength } from "@/channels/limits";
import {
  closeDialog, DialogActions, DialogError, DialogForm, DialogText, DialogTitle, ModalDialog,
} from "@/components/dialog/ModalDialog";
import { Button, Field, FieldError, FieldHint, FieldLabel, TextArea, TextInput } from "@/components/ui";
import { post, type PendingPost } from "./channel-client";
import { setFlash } from "./flash";
import styles from "./channels.module.css";

type Errors = { name?: string; description?: string };

const lengthOf = (value: string) => [...value.trim()].length;

/** チャンネルの作成（CH-03、API-CH-02。docs/DESIGN.md §9.22）。作成したら、そのチャンネルを開いて成功の案内を出す。 */
export function CreateDialog({ open, onClose, canBeAnonymous }: {
  open: boolean;
  onClose: () => void;
  /** 「匿名で作成する」を出すか。学校管理者には出さない。 */
  canBeAnonymous: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const pending: PendingPost = useRef(null);
  const inFlight = useRef(false);
  const nameField = useRef<HTMLInputElement>(null);
  const descriptionField = useRef<HTMLTextAreaElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);

  function reset() {
    setName("");
    setDescription("");
    setAnonymous(false);
  }

  /** 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。 */
  function showErrors(next: Errors) {
    flushSync(() => {
      setErrors(next);
      setSending(false);
    });
    (next.name ? nameField : descriptionField).current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = event.currentTarget;
    const invalid: Errors = {};
    if (lengthOf(name) === 0) invalid.name = "チャンネル名を入力してください。";
    else if (lengthOf(name) > channelNameMaxLength) invalid.name = `チャンネル名は${channelNameMaxLength}文字以内で入力してください。`;
    if (lengthOf(description) > channelDescriptionMaxLength) {
      invalid.description = `説明は${channelDescriptionMaxLength}文字以内で入力してください。`;
    } else if (/[\r\n]/.test(description.trim())) invalid.description = "説明に改行は使えません。";
    if (invalid.name || invalid.description) return showErrors(invalid);

    inFlight.current = true;
    setSending(true);
    setErrors({});
    setNotice("");
    const result = await post("/api/v1/channels",
      { name: name.trim(), description: description.trim(), anonymous: canBeAnonymous && anonymous }, pending, "channel");
    inFlight.current = false;
    if (result.kind === "done") {
      setSending(false);
      setFlash(anonymous ? "チャンネルを匿名で作成しました。" : "チャンネルを作成しました。");
      reset();
      closeDialog(form);
      router.push(`/channels/${encodeURIComponent(result.id)}`);
      return;
    }
    if (result.kind === "rejected" && result.status === 422) {
      const next: Errors = {};
      for (const field of result.fields) {
        if (field.path === "name") {
          next.name ??= field.code === "duplicate" ? "同じ名前のチャンネルがあります。別の名前にしてください。" : field.message;
        } else if (field.path === "description") next.description ??= field.message;
      }
      if (next.name || next.description) return showErrors(next);
    }
    setSending(false);
    setNotice(result.kind === "unconfirmed"
      ? "作成の結果を確認できませんでした。内容を変えずにもう一度「作成する」を選ぶと、同じ操作として確認できます。"
      : result.code === "PROFILE_WRITE_RESTRICTED" ? "プロフィールが非表示のため、チャンネルを作成できません。"
      : [401, 403].includes(result.status) ? "現在チャンネルを作成できません。ログイン状態や権限を確認してください。"
      : "チャンネルを作成できませんでした。時間をおいてもう一度お試しください。");
  }

  return (
    <ModalDialog open={open} labelledBy={`${id}-title`} describedBy={`${id}-lead`} initialFocus={nameField} busy={sending}
      onClose={() => {
        // 結果を確認できなかったとき（再送のキーが残っているとき）は、送り直せるよう入力を残す。
        if (!pending.current) reset();
        setErrors({});
        setNotice("");
        onClose();
      }}>
      <DialogForm method="dialog" onSubmit={submit} noValidate aria-busy={sending}>
        <DialogTitle id={`${id}-title`}>チャンネルを作成</DialogTitle>
        <DialogText id={`${id}-lead`}>
          作成したチャンネルは、審査なしですぐに公開されます。作成したチャンネルは、あとから削除できます。
        </DialogText>
        <Field>
          <FieldLabel htmlFor={`${id}-name`} required>チャンネル名</FieldLabel>
          <TextInput ref={nameField} id={`${id}-name`} value={name} autoComplete="off" required readOnly={sending}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={`${id}-name-hint${errors.name ? ` ${id}-name-error` : ""}`}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((current) => ({ ...current, name: undefined }));
            }} />
          <FieldHint id={`${id}-name-hint`}>
            {channelNameMaxLength}文字以内。ほかのチャンネルと同じ名前は使えません。（{lengthOf(name)} / {channelNameMaxLength}）
          </FieldHint>
          {errors.name ? <FieldError id={`${id}-name-error`}>{errors.name}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-description`} optional>説明</FieldLabel>
          <TextArea ref={descriptionField} id={`${id}-description`} rows={3} value={description} readOnly={sending}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={`${id}-description-hint${errors.description ? ` ${id}-description-error` : ""}`}
            onChange={(event) => {
              setDescription(event.target.value);
              setErrors((current) => ({ ...current, description: undefined }));
            }} />
          <FieldHint id={`${id}-description-hint`}>
            どんな話をする場所かを、改行なしで書きます。{channelDescriptionMaxLength}文字以内。（{lengthOf(description)} / {channelDescriptionMaxLength}）
          </FieldHint>
          {errors.description ? <FieldError id={`${id}-description-error`}>{errors.description}</FieldError> : null}
        </Field>
        {canBeAnonymous ? (
          <div>
            <label className={styles.checkbox}>
              <input type="checkbox" checked={anonymous} disabled={sending} aria-describedby={`${id}-anonymous-hint`}
                onChange={(event) => setAnonymous(event.target.checked)} />
              匿名で作成する
            </label>
            <FieldHint id={`${id}-anonymous-hint`}>
              作成者を、このチャンネルだけで使う記号（例：匿名#3f2a）で表示します。学校管理者と、通報に対応する管理者は作成者を確認できます。
            </FieldHint>
          </div>
        ) : null}
        {notice ? <DialogError>{notice}</DialogError> : null}
        <DialogActions>
          <Button type="button" variant="secondary" pending={sending}
            onClick={(event) => closeDialog(event.currentTarget)}>キャンセル</Button>
          <Button type="submit" pending={sending}>{sending ? "作成中…" : "作成する"}</Button>
        </DialogActions>
      </DialogForm>
    </ModalDialog>
  );
}
