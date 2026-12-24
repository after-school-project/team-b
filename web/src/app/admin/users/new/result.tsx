"use client";

import { useId, useState } from "react";
import { flushSync } from "react-dom";
import { distributionCsv, formatLinkExpiry } from "@/admin/account-csv";
import { Button } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { copyText, downloadTextFile } from "../link-output";
import { SetupLinkNotes } from "../setup-link-notes";
import { skipReasonText, type SetupLink, type Skipped } from "../setup-link-outcome";
import styles from "./account-issue.module.css";
import { DataTable, RoleBadges, StepTitle, SuccessNotice, WarningNotice } from "./parts";

/** 設定用リンクを手元に残せたか。`downloading` は、CSVのダウンロードを始めたが、保存できたことをまだ確かめていない。 */
export type SaveState = "none" | "downloading" | "saved";

export type IssueResult = { reissued: boolean; links: SetupLink[]; expiresAt: string | null; skipped: Skipped[] };

const hiddenName = "表示名非公開";
const nameOf = ({ displayName }: SetupLink) => displayName ?? hiddenName;

function doneMessage({ reissued, links, skipped }: IssueResult): string {
  if (!reissued) return `${links.length}人のアカウントを発行しました。`;
  if (links.length === 0) return "設定用リンクを発行し直した人はいません。";
  return `${links.length}人の設定用リンクを発行し直しました。${skipped.length > 0 ? `${skipped.length}人は変えていません。` : ""}`;
}

/** 保存する日時（端末の時刻）。同じ日に続けて発行しても、別のファイル名にする。 */
function fileTimestamp(now: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/**
 * 結果（AD-12）。設定用リンクを一度だけ表示する。名前・所属・ログインIDは、サーバーが返した登録済みの値だけを使う。
 * 読み込んだCSVの行がずれていても、リンクを別の人の名前と組み合わせて渡さないため。
 */
export function Result({ result, single, onSaveState, onAgain, onLeave }: {
  result: IssueResult;
  /** 「1人ずつ」の発行か。1人分の設定用リンクを文字でも表示する。 */
  single: boolean;
  /** 全員分のリンクをコピーするか、CSVを保存できたことを管理者が確かめたら `saved` にする。 */
  onSaveState: (state: Exclude<SaveState, "none">) => void;
  onAgain: () => void;
  onLeave: () => void;
}) {
  const { links, expiresAt, skipped } = result;
  const [copied, setCopied] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState<{ message: string; failed?: boolean } | null>(null);
  /** CSVの保存の確認を待っているか。 */
  const [confirming, setConfirming] = useState(false);
  const savedId = useId();
  const expiry = expiresAt ? formatLinkExpiry(expiresAt) : "";
  const only = single && links.length === 1 ? links[0] : null;

  async function copy(link: SetupLink) {
    if (!await copyText(link.setupUrl)) {
      setNote({
        message: only ? "コピーできませんでした。リンクの文字を選択してコピーしてください。"
          : "コピーできませんでした。「配布用CSVを保存」を使ってください。",
        failed: true,
      });
      return;
    }
    const next = new Set([...copied, link.userId]);
    setCopied(next);
    setNote({ message: only ? "リンクをコピーしました。" : `${nameOf(link)}さん（${link.username}）のリンクをコピーしました。` });
    if (next.size === links.length) onSaveState("saved");
  }

  function saveCsv() {
    if (!expiresAt) return;
    downloadTextFile(`設定用リンク_${fileTimestamp(new Date())}.csv`, distributionCsv(links, expiresAt));
    setNote(null);
    setConfirming(true);
    onSaveState("downloading");
  }

  /** 保存できたかは画面から分からないため、管理者がファイルを確かめるまでは保存済みにしない。 */
  function confirmSaved() {
    flushSync(() => {
      setConfirming(false);
      setNote({ message: "配布用CSVを保存しました。送り終えたら、ファイルを削除してください。" });
      onSaveState("saved");
    });
    document.getElementById(savedId)?.focus();
  }

  const noteView = note ? (
    note.failed ? <p key={note.message} className={cx(styles.notice, styles.error)} role="alert">{note.message}</p>
      : <SuccessNotice key={note.message} id={savedId}>{note.message}</SuccessNotice>
  ) : null;
  const copyButton = (link: SetupLink) => (
    <Button type="button" variant="secondary" aria-label={`${copied.has(link.userId) ? "コピー済み" : "リンクをコピー"}（${link.username}）`}
      onClick={() => void copy(link)}>{copied.has(link.userId) ? "コピー済み" : "リンクをコピー"}</Button>
  );

  return (
    <section className={only ? styles.section : styles.fullSection} aria-label="結果">
      <StepTitle step={3}>結果</StepTitle>
      {links.length > 0 ? <SuccessNotice>{doneMessage(result)}</SuccessNotice> : <WarningNotice title={doneMessage(result)} />}
      {links.length > 0 ? (
        <WarningNotice title="設定用リンクは、この画面を離れると二度と表示できません。">
          <span>{only ? "離れる前に、リンクをコピーしてください。" : "離れる前に、配布用CSVを保存するか、全員分のリンクをコピーしてください。"}</span>
        </WarningNotice>
      ) : null}
      {only ? (
        <div className={styles.panel}>
          <dl className={styles.facts}>
            <div><dt>表示名</dt><dd>{nameOf(only)}</dd></div>
            <div><dt>ログインID</dt><dd className={styles.loginId}>{only.username}</dd></div>
            {/* 管理者が誤って開かないよう、押して開くリンクにしない。 */}
            <div><dt>設定用リンク</dt><dd className={styles.setupUrl}>{only.setupUrl}</dd></div>
            <div><dt>リンクの期限</dt><dd>{expiry}まで（7日間）</dd></div>
          </dl>
          <div className={styles.actions}>
            <Button type="button" wide className={styles.fullOnNarrow} onClick={() => void copy(only)}>リンクをコピー</Button>
          </div>
          {noteView}
          <SetupLinkNotes />
        </div>
      ) : links.length > 0 ? (
        <>
          <div>
            <div className={styles.actions}>
              <Button type="button" wide className={styles.fullOnNarrow} onClick={saveCsv}>配布用CSVを保存</Button>
            </div>
            <p className={styles.csvHelp}>
              実名・ログインID・設定用リンク・期限が、1人1行で入ります。リンクの期限は{expiry}（7日間）です。
            </p>
            <p className={styles.csvHelp}>
              Excelで開くと、先頭の0が消えるなど、ログインIDの表示が変わることがあります（例：001234 → 1234）。本人に伝えるログインIDは、下の一覧で確かめてください。
            </p>
          </div>
          {confirming ? (
            <div className={cx(styles.notice, styles.saveCheck)}>
              <div role="status">
                <strong>配布用CSVのダウンロードを始めました。</strong>
                <p>ファイルを開き、{links.length}人分が入っていることを確かめてから、「保存を確認した」を押してください。ファイルがないときは、もう一度「配布用CSVを保存」を押してください。</p>
              </div>
              <div className={styles.actions}>
                <Button type="button" variant="secondary" className={styles.fullOnNarrow} onClick={confirmSaved}>保存を確認した</Button>
              </div>
            </div>
          ) : null}
          {noteView}
          <div className={styles.wide}>
            <DataTable label="設定用リンク" className={styles.middle}
              heads={[["ログインID", 24], ["表示名", 22], ["実名", 18], ["所属", 16], ["設定用リンク", 20]]}
              rows={links.map((link) => ({
                key: link.userId,
                cells: [<span key="id" className={styles.loginId}>{link.username}</span>, nameOf(link), link.privateRealName,
                  <RoleBadges key="role" baseRole={link.baseRole} />, copyButton(link)],
              }))} />
          </div>
          <ul className={styles.cards} aria-label="設定用リンク">
            {links.map((link) => (
              <li key={link.userId} className={styles.card}>
                <RoleBadges baseRole={link.baseRole} />
                <h3>{nameOf(link)}</h3>
                <dl className={styles.cardFacts}>
                  <div><dt>ログインID</dt><dd className={styles.loginId}>{link.username}</dd></div>
                  <div><dt>実名</dt><dd>{link.privateRealName}</dd></div>
                </dl>
                {copyButton(link)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {skipped.length > 0 ? (
        <div className={styles.skipped}>
          <h3>変えていない人（{skipped.length}人）</h3>
          <DataTable label="変えていない人" heads={[["ログインID", 46], ["理由", 54]]}
            rows={skipped.map(({ username, reason }) => ({
              key: username, cells: [<span key="id" className={styles.loginId}>{username}</span>, skipReasonText(reason)],
            }))} />
        </div>
      ) : null}
      {!only && links.length > 0 ? <SetupLinkNotes /> : null}
      <div className={styles.actions}>
        <Button type="button" variant="secondary" className={styles.fullOnNarrow} onClick={onAgain}>続けて発行する</Button>
        <Button type="button" variant="text" onClick={onLeave}>利用者一覧へ</Button>
      </div>
    </section>
  );
}
