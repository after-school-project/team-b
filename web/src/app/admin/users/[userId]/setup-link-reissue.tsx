"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { formatLinkExpiry } from "@/admin/account-csv";
import { useKeyedRequest } from "@/app/use-keyed-request";
import { DialogActions, DialogForm, DialogSubject, DialogText, DialogTitle, ModalDialog } from "@/components/dialog/ModalDialog";
import { Button } from "@/components/ui";
import manageStyles from "../../manage.module.css";
import { OutcomeAlert, type OutcomeAlertMessage } from "../../outcome-alert";
import styles from "../../review.module.css";
import { outcomeMessage } from "../../submit-outcome";
import { copyText } from "../link-output";
import { SetupLinkNotes } from "../setup-link-notes";
import { setupLinkOutcome, type SetupLink, type SetupLinkOutcome } from "../setup-link-outcome";
import { useLeaveGuard } from "../use-leave-guard";

type Issued = { link: SetupLink; expiresAt: string };

const action = "設定用リンクの発行し直し";

/**
 * 設定用リンクの発行し直し（API-US-08。AD-11。docs/DESIGN.md §9.16）。影響の確認 → 結果を、同じダイアログの中で進める。
 * リンクは一度しか表示できないため、コピーしないまま閉じる・離れるときは、同じダイアログの中で確認する。
 */
export function SetupLinkReissue({ userId, name, username, version, disabled, onOpen, onDone }: {
  userId: string;
  name: string;
  username: string;
  version: number;
  disabled: boolean;
  onOpen: () => void;
  onDone: (message: string) => void;
}) {
  const id = useId();
  const router = useRouter();
  const opener = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [alert, setAlert] = useState<OutcomeAlertMessage | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [copy, setCopy] = useState<"none" | "copied" | "failed">("none");
  /** コピーせずに閉じる・離れる確認を出しているか。`href` は離れる先（なければダイアログを閉じるだけ）。 */
  const [leaving, setLeaving] = useState<{ href?: string } | null>(null);
  /** 発行し直しは済んでいるが、リンクを受け取れなかった。その時点の版番号。 */
  const [lostVersion, setLostVersion] = useState<number | null>(null);
  /** Escape の連打などでブラウザーに閉じられたとき、確認を出し直すために作り直す回数。 */
  const [attempt, setAttempt] = useState(0);
  const { sending, submit } = useKeyedRequest<SetupLinkOutcome>(
    `/api/v1/admin/users/${encodeURIComponent(userId)}/password-reset`, setupLinkOutcome,
  );
  const unsaved = issued !== null && copy !== "copied";
  const step = leaving ? "leaving" : issued ? "issued" : "ask";

  // 段階が変わったことが伝わるよう、新しい見出しへフォーカスを移す。
  useEffect(() => {
    if (open) title.current?.focus();
  }, [open, step, attempt]);

  useLeaveGuard({ active: sending || unsaved, backHref: "/admin/users" }, ({ href }) => {
    if (!sending) setLeaving({ href });
  });

  function finish() {
    const completed = issued !== null || lostVersion !== null;
    setOpen(false);
    setAlert(null);
    setIssued(null);
    setCopy("none");
    setLeaving(null);
    setLostVersion(null);
    // 版番号が変わったため、閉じてから画面を読み直す。
    if (completed) onDone("設定用リンクを発行し直しました。");
  }

  /** 閉じる操作。コピーしていなければ、閉じずに確認を出す。 */
  function requestClose() {
    if (sending) return;
    if (!unsaved) {
      finish();
      return;
    }
    // 確認を出しているときの Escape は、リンクの表示に戻す。
    setLeaving((current) => current ? null : {});
    setAttempt((current) => current + 1);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setAlert(null);
    const outcome = await submit({ expectedVersion: Math.max(version, lostVersion ?? 0), confirmed: true });
    if (!outcome) return;
    switch (outcome.kind) {
      case "issued":
        if (outcome.links.length === 1 && outcome.expiresAt) setIssued({ link: outcome.links[0], expiresAt: outcome.expiresAt });
        else setAlert(outcomeMessage("failed", action));
        return;
      case "replayed":
        setLostVersion(outcome.version);
        setAlert({
          message: "発行し直しは済んでいますが、設定用リンクは表示できません。もう一度「発行し直す」を押すと、新しいリンクを表示します。",
          reload: false,
        });
        return;
      case "taken":
      case "rejected":
        setAlert(outcomeMessage("failed", action));
        return;
      default:
        setAlert(outcomeMessage(outcome.kind, action));
    }
  }

  function leave() {
    const href = leaving?.href;
    flushSync(finish);
    if (href) router.push(href);
  }

  function content() {
    if (step === "leaving") {
      return (
        <>
          <DialogTitle ref={title} id={`${id}-title`} tabIndex={-1}>設定用リンクをコピーせずに閉じますか？</DialogTitle>
          <DialogText id={`${id}-description`}>
            まだリンクをコピーしていません。閉じると、リンクは二度と表示できません。渡せなかったときは、発行し直しが必要です。
          </DialogText>
          <DialogActions>
            <Button type="button" variant="secondary" onClick={() => setLeaving(null)}>リンクの表示に戻る</Button>
            <Button type="button" variant="danger" onClick={leave}>コピーせずに閉じる</Button>
          </DialogActions>
        </>
      );
    }
    if (issued) {
      const { link, expiresAt } = issued;
      return (
        <>
          <DialogTitle ref={title} id={`${id}-title`} tabIndex={-1}>設定用リンクを発行し直しました</DialogTitle>
          <DialogText id={`${id}-description`}>
            <strong>設定用リンクは、閉じると二度と表示できません。</strong>閉じる前に、リンクをコピーしてください。
          </DialogText>
          <dl className={manageStyles.linkFacts}>
            <div><dt>表示名</dt><dd>{link.displayName ?? "表示名非公開"}</dd></div>
            <div><dt>ログインID</dt><dd>{link.username}</dd></div>
            {/* 管理者が誤って開かないよう、押して開くリンクにしない。 */}
            <div><dt>設定用リンク</dt><dd className={manageStyles.setupUrl}>{link.setupUrl}</dd></div>
            <div><dt>リンクの期限</dt><dd>{formatLinkExpiry(expiresAt)}まで（7日間）</dd></div>
          </dl>
          <SetupLinkNotes />
          {copy === "copied" ? <p className={styles.success} role="status">リンクをコピーしました。</p> : null}
          {copy === "failed" ? (
            <OutcomeAlert alert={{ message: "コピーできませんでした。リンクの文字を選択してコピーしてください。", reload: false }} />
          ) : null}
          <DialogActions>
            <Button type="button" variant="secondary" onClick={requestClose}>閉じる</Button>
            <Button type="button" onClick={async () => setCopy(await copyText(link.setupUrl) ? "copied" : "failed")}>リンクをコピー</Button>
          </DialogActions>
        </>
      );
    }
    return (
      <DialogForm onSubmit={onSubmit} noValidate aria-busy={sending}>
        <DialogTitle ref={title} id={`${id}-title`} tabIndex={-1}>設定用リンクを発行し直す</DialogTitle>
        <DialogSubject>対象：{name}（ログインID：{username}）</DialogSubject>
        <ul id={`${id}-description`} className={manageStyles.notes}>
          <li>今のパスワード・登録済みのパスキー・前に発行したリンクは使えなくなります。</li>
          <li>ログイン中の端末は、すべてログアウトされます。</li>
          <li>本人は、新しいリンクでパスワードを決めるまでログインできません。</li>
        </ul>
        <OutcomeAlert alert={alert} />
        <DialogActions>
          <Button type="button" variant="secondary" disabled={sending} onClick={requestClose}>キャンセル</Button>
          <Button type="submit" variant="danger" aria-disabled={sending || undefined}>{sending ? "発行し直しています…" : "発行し直す"}</Button>
        </DialogActions>
      </DialogForm>
    );
  }

  return (
    <>
      <Button ref={opener} type="button" variant="dangerQuiet" aria-haspopup="dialog" disabled={disabled} onClick={() => {
        onOpen();
        setOpen(true);
      }}>設定用リンクを発行し直す</Button>
      <ModalDialog key={attempt} open={open} onClose={requestClose} returnFocus={() => opener.current?.focus()} initialFocus={title}
        busy={sending} labelledBy={`${id}-title`} describedBy={`${id}-description`}>
        {content()}
      </ModalDialog>
    </>
  );
}
