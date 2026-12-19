"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ReasonField, reasonError } from "@/app/admin/reason-field";
import adminStyles from "@/app/admin/review.module.css";
import {
  closeDialog, DialogActions, DialogError, DialogForm, DialogText, DialogTitle, ModalDialog,
} from "@/components/dialog/ModalDialog";
import { Button } from "@/components/ui";

type Visibility = "hidden" | "public";
/** 対象の種類（APIの resource.type）と、管理APIのパス。 */
const targetPaths = {
  question: "questions", response: "responses", channel: "channels", channel_comment: "channel-comments",
} as const;
type VisibilityTarget = keyof typeof targetPaths;
type Reply = {
  data?: { resource: { type: string; id: string }; state: string; version: number };
  error?: { code: string; fields?: { path: string }[] };
};

export type VisibilityDialogProps = {
  open: boolean;
  onClose: () => void;
  /** 閉じた後のフォーカスの戻り先（「…」・ボタン）。 */
  returnFocus?: () => void;
  target: VisibilityTarget;
  id: string;
  /** 対象の種類の名前（質問・回答・コメント・返信・投稿・チャンネル）。 */
  kind: string;
  version: number;
  /** 設定する公開状態。hidden は非表示にする、public は復元する。 */
  visibility: Visibility;
  /** 通報案件から開いたときの案件ID（AD-09）。 */
  sourceCaseId?: string;
  /** 変更できた後に対象を読み直す。読み直せたら true。省くと画面全体を再取得する。 */
  onChanged?: () => Promise<boolean>;
  /** 成功の案内（「非表示にしました。」など）。 */
  onStatus: (text: string) => void;
};

/**
 * 管理者による投稿の非表示・復元（QA-02・CH-02・AD-09、API-AD-07・08、API-ACH-01・02。docs/DESIGN.md §9.4）。理由の入力欄を含むダイアログで確定する。
 * 非表示は本人向け理由（必須。投稿者に通知する）、復元は復元理由（任意。監査ログに記録する）。
 * 変更の後は、画面の再取得（または `onChanged`）が終わるまで、古い版番号での送信を受け付けない。
 */
export function VisibilityDialog({
  open, onClose, returnFocus, target, id, kind, version, visibility, sourceCaseId, onChanged, onStatus,
}: VisibilityDialogProps) {
  const router = useRouter();
  const pending = useRef<{ body: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; reload?: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const [committedVersion, setCommittedVersion] = useState(0);
  const [refreshing, refresh] = useTransition();
  const busy = sending || refreshing;
  const awaitingVersion = version < committedVersion;
  const hiding = visibility === "hidden";
  const action = hiding ? "非表示にする" : "復元する";
  const reasonLabel = hiding ? "本人向け理由" : "復元理由";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || busy || awaitingVersion) return;
    const form = event.currentTarget;
    const invalid = hiding || reason.trim() ? reasonError(reason, reasonLabel) : null;
    // 欄へフォーカスを移したときにエラーも読み上げられるよう、先にエラーを描画して欄に関連付ける。
    flushSync(() => setInputError(invalid));
    if (invalid) {
      document.getElementById(reasonId)?.focus();
      return;
    }

    inFlight.current = true;
    setSending(true);
    setError(null);
    const body = JSON.stringify({ expectedVersion: version, visibility, reason: reason.trim(), sourceCaseId });
    const key = pending.current?.body === body ? pending.current.key : crypto.randomUUID();
    pending.current = { body, key };
    try {
      const response = await fetch(`/api/v1/admin/${targetPaths[target]}/${encodeURIComponent(id)}/visibility`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
      });
      const result: Reply | null = await response.json().catch(() => null);
      if (response.ok) {
        const data = result?.data;
        if (data?.resource?.type !== target || data.resource.id !== id || data.state !== visibility
          || data.version !== version + 1) throw new Error("Visibility result unreadable");

        pending.current = null;
        setCommittedVersion(data.version);
        setReason("");
        closeDialog(form);
        const done = hiding ? "非表示にしました。" : "復元しました。";
        if (onChanged) {
          const loaded = await onChanged();
          onStatus(loaded ? done : `${done}画面を再読込すると最新の状態を表示します。`);
        } else {
          onStatus(done);
          refresh(() => router.refresh());
        }
        return;
      }
      if (!result?.error || response.status >= 500) throw new Error("Visibility result unavailable");
      pending.current = null;
      if (result.error.fields?.some(({ path }) => path === "reason")) {
        setInputError(`${reasonLabel}を確認してください。`);
      } else if (["VERSION_CONFLICT", "STATE_CONFLICT", "CASE_CLOSED"].includes(result.error.code)) {
        setError(sourceCaseId
          ? { message: "内容が更新されています。最新の内容を確認してください。", reload: true }
          : { message: "投稿が更新されています。画面を再読込して、最新の状態を確認してください。" });
      } else if ([401, 403, 404].includes(response.status)) {
        setError({ message: "現在この投稿の公開状態を変更できません。" });
      } else {
        setError({ message: "公開状態を変更できませんでした。時間をおいてもう一度お試しください。" });
      }
    } catch {
      setError({ message: "変更の結果を確認できませんでした。もう一度実行すると、同じ操作として確認できます。" });
    } finally {
      setSending(false);
      inFlight.current = false;
    }
  }

  return (
    <ModalDialog open={open} labelledBy={titleId} describedBy={descriptionId} busy={sending} returnFocus={returnFocus}
      onClose={() => {
        // 結果を確認できなかったとき（再送のキーが残っているとき）は、送り直せるよう入力した理由を残す。
        if (!pending.current) setReason("");
        setInputError(null);
        setError(null);
        onClose();
      }}>
      <DialogForm method="dialog" onSubmit={submit} noValidate aria-busy={sending}>
        <DialogTitle id={titleId}>{kind}を{action}</DialogTitle>
        <DialogText id={descriptionId}>{hiding
          ? "投稿の内容は本人と権限のある管理者だけに表示されます。"
          : "投稿の内容を利用者に再び公開します。"}</DialogText>
        <ReasonField id={reasonId} label={reasonLabel} required={hiding ? "必須" : undefined}
          help={hiding ? "入力した理由を投稿者に通知します。" : "入力した理由は監査ログに記録します。"}
          value={reason} error={inputError} disabled={sending} onChange={(value) => {
            setReason(value);
            setInputError(null);
          }} />
        {error ? <DialogError>{error.message}</DialogError> : null}
        <DialogActions>
          {error?.reload ? <Button type="button" variant="secondary" onClick={() => window.location.reload()}>最新の内容を読み込む</Button> : null}
          <Button type="button" variant="secondary" pending={sending}
            onClick={(event) => closeDialog(event.currentTarget)}>キャンセル</Button>
          <Button type="submit" variant={hiding ? "danger" : "secondary"} pending={sending || awaitingVersion}>
            {sending ? "変更中…" : action}
          </Button>
        </DialogActions>
      </DialogForm>
    </ModalDialog>
  );
}

/**
 * 非表示・復元のボタンとダイアログ。通報案件の詳細（AD-09）で使う。Q&A詳細は「その他の操作」（…）から `VisibilityDialog` を開く。
 */
export function VisibilityAction({ target, id, kind, version, visibility, sourceCaseId, onChanged, children }: {
  target: VisibilityTarget;
  id: string;
  kind: string;
  version: number;
  visibility: Visibility;
  sourceCaseId?: string;
  onChanged?: () => Promise<boolean>;
  /** 成功案内の直後に並べる、案件概要の操作リンク。 */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  const statusRef = useRef<HTMLParagraphElement>(null);
  const hiding = visibility === "hidden";
  useEffect(() => {
    if (status && !open) statusRef.current?.focus();
  }, [open, status]);
  return (
    <>
      {status ? <p ref={statusRef} className={adminStyles.success} role="status" tabIndex={-1}>{status}</p> : null}
      {children}
      <Button type="button" variant={hiding ? "dangerQuiet" : "secondary"} aria-haspopup="dialog"
        onClick={() => {
          setStatus("");
          setOpen(true);
        }}>{kind}を{hiding ? "非表示にする" : "復元する"}</Button>
      <VisibilityDialog open={open} onClose={() => setOpen(false)} target={target} id={id} kind={kind} version={version}
        visibility={visibility} sourceCaseId={sourceCaseId} onChanged={onChanged} onStatus={setStatus} />
    </>
  );
}
