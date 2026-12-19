"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { baseRoleLabels } from "@/app/admin/labels";
import { closeDialog, DialogActions, DialogText, DialogTitle, ModalDialog } from "@/components/dialog/ModalDialog";
import { Button } from "@/components/ui";
import { get } from "./channel-client";
import styles from "./channels.module.css";

type Writer = { alias: string; userId: string; displayName: string | null; baseRole: keyof typeof baseRoleLabels };

export type RevealWriterDialogProps = {
  open: boolean;
  onClose: () => void;
  returnFocus?: () => void;
  channelId: string;
  alias: string;
};

/**
 * 匿名の書き手の確認（CH-02、API-ACH-03。docs/DESIGN.md §9.22）。学校管理者だけが開ける（可否はAPIで判定する）。
 * 開いたときに取得し、表示名・ユーザーID・所属を示す。理由の入力と監査ログへの記録はしない（2026-12-12 承認者の方針）。
 * 閉じたら内容を破棄し、画面の中に残さない。
 */
export function RevealWriterDialog({ open, onClose, returnFocus, channelId, alias }: RevealWriterDialogProps) {
  const id = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  return (
    <ModalDialog open={open} onClose={onClose} returnFocus={returnFocus} labelledBy={`${id}-title`} initialFocus={closeButton}>
      <DialogTitle id={`${id}-title`}>匿名#{alias} のユーザー</DialogTitle>
      <WriterFacts channelId={channelId} alias={alias} />
      <DialogActions>
        <Button ref={closeButton} type="button" variant="secondary"
          onClick={(event) => closeDialog(event.currentTarget)}>閉じる</Button>
      </DialogActions>
    </ModalDialog>
  );
}

/** ダイアログが開いている間だけ描画される（ModalDialog は閉じている間、中身を描画しない）。 */
function WriterFacts({ channelId, alias }: { channelId: string; alias: string }) {
  const [writer, setWriter] = useState<Writer | "loading" | "failed">("loading");
  useEffect(() => {
    let current = true;
    void get<Writer>(`/api/v1/admin/channels/${encodeURIComponent(channelId)}/anonymous-writers/${encodeURIComponent(alias)}`)
      .then((result) => {
        if (current) setWriter(result?.data ?? "failed");
      });
    return () => { current = false; };
  }, [channelId, alias]);

  return (
    <div className={styles.reveal} aria-live="polite" aria-busy={writer === "loading"}>
      {writer === "loading" ? <DialogText>読み込み中…</DialogText>
        : writer === "failed" ? <DialogText>このユーザーの情報を表示できません。時間をおいて、もう一度開いてください。</DialogText>
        : (
          <>
            <dl className={styles.revealFacts}>
              <div>
                <dt>表示名</dt>
                <dd>
                  <Link href={`/admin/users/${encodeURIComponent(writer.userId)}`}>{writer.displayName ?? "非表示のプロフィール"}</Link>
                </dd>
              </div>
              <div><dt>ユーザーID</dt><dd>{writer.userId}</dd></div>
              <div><dt>所属</dt><dd>{baseRoleLabels[writer.baseRole]}</dd></div>
            </dl>
            <DialogText>
              このチャンネルの「匿名#{alias}」の書き込みは、すべてこの人のものです。本人には通知しません。
            </DialogText>
          </>
        )}
    </div>
  );
}
