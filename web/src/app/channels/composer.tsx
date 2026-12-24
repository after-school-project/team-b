"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { channelCommentMaxLength } from "@/channels/limits";
import { useEarlyInput } from "@/components/account/use-early-input";
import { Button, FieldError, TextArea, VisuallyHidden } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { get, post, type PendingPost } from "./channel-client";
import styles from "./channels.module.css";

/** 文字数を出し始める数。上限に近づいたときだけ出す。 */
const counterFrom = 400;
const inputMaxHeight = 160;

/**
 * 書き込みの入力欄（CH-02、API-CH-06・09。docs/DESIGN.md §9.22）。画面の下に固定し、左から匿名のスイッチ・入力欄・「送信」を並べる。
 * - Enter では送信しない（日本語入力の確定と重なるため）。
 * - 匿名をオンにしたときに記号が未確保なら確保し、送信の前に「匿名#3f2a」を示す。示せるまでは送信できない。
 *   送信した後もオンのままにする。記号を確保できなくても自動ではオフにしない（気付かないまま名前で書き込むのを防ぐため）。
 *   オフにするのは本人の操作だけである。
 */
export function Composer({ channelId, channelName, myAlias, canBeAnonymous, anonymous, onAnonymousChange, onPosted, onClosed }: {
  channelId: string;
  channelName: string;
  /** 本人がこのチャンネルで確保済みの記号。未確保なら null。 */
  myAlias: string | null;
  /** 匿名のスイッチを出すか。学校管理者には出さない。 */
  canBeAnonymous: boolean;
  /** 匿名で書き込むか。書き込みの表示を開き直しても保てるよう、親が持つ。 */
  anonymous: boolean;
  onAnonymousChange: (anonymous: boolean) => void;
  /** 書き込めたとき。`alias` は匿名で書き込んだときの記号。 */
  onPosted: (commentId: string, alias: string | null) => Promise<void>;
  /** チャンネルが非表示・削除になっていて書き込めなかったとき。 */
  onClosed: () => void;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const pending: PendingPost = useRef(null);
  const pendingAlias: PendingPost = useRef(null);
  const inFlight = useRef(false);
  const reserving = useRef(false);
  const [value, setValue] = useState("");
  const form = useEarlyInput(["body"], (_, entered) => {
    setValue(entered);
    fit();
  });
  const [reserved, setReserved] = useState<string | null>(null);
  /** 記号を確保できなかったか。匿名のまま、記号がない状態で開き直したときも、やり直せるようにする。 */
  const [aliasFailed, setAliasFailed] = useState(anonymous && myAlias === null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const alias = myAlias ?? reserved;
  const length = [...value].length;
  const path = `/api/v1/channels/${encodeURIComponent(channelId)}`;

  // 入力や匿名の案内で欄が高くなったとき、読んでいた書き込みが欄の裏に隠れないよう、増えた分だけ画面を送る。
  // 書き込みが少なく、チャンネルの高さが変わらないときは送らない。
  useEffect(() => {
    const composer = form.current!;
    const channel = composer.parentElement!;
    let before: [number, number] | null = null;
    const observer = new ResizeObserver(() => {
      const after: [number, number] = [composer.offsetHeight, channel.offsetHeight];
      const grown = before ? Math.min(after[0] - before[0], after[1] - before[1]) : 0;
      before = after;
      if (grown > 0) window.scrollBy(0, grown);
    });
    observer.observe(composer);
    return () => observer.disconnect();
  }, [form]);

  /** 入力に合わせて高さを変える（最大160px）。 */
  function fit() {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight + 2, inputMaxHeight)}px`;
  }

  /** 匿名の記号を確保して読み取る。できなければ匿名のまま送信を止め、やり直しを案内する。 */
  async function reserve() {
    if (reserving.current) return;
    reserving.current = true;
    setAliasFailed(false);
    const result = await post(`${path}/anonymous-alias`, {}, pendingAlias, "channel_alias");
    const channel = result.kind === "done" ? await get<{ myAlias: string | null }>(path) : null;
    reserving.current = false;
    if (channel?.data.myAlias) setReserved(channel.data.myAlias);
    else setAliasFailed(true);
  }

  function toggle() {
    if (inFlight.current) return;
    setNotice("");
    onAnonymousChange(!anonymous);
    if (!anonymous && !alias) void reserve();
  }

  /** 先にエラーを描画して欄に関連付けてから、フォーカスを移す。 */
  function showError(message: string) {
    flushSync(() => {
      setError(message);
      setSending(false);
    });
    field.current?.focus();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || (anonymous && !alias)) return;
    if (!value.trim()) return showError("書き込む内容を入力してください。");
    if (length > channelCommentMaxLength) return showError(`書き込みは${channelCommentMaxLength}文字以内で入力してください。`);

    inFlight.current = true;
    setSending(true);
    setError("");
    setNotice("");
    const result = await post(`${path}/comments`, { body: value.trim(), anonymous }, pending, "channel_comment");
    inFlight.current = false;
    if (result.kind === "done") {
      flushSync(() => {
        setValue("");
        setSending(false);
      });
      fit();
      field.current?.focus({ preventScroll: true });
      await onPosted(result.id, anonymous ? alias : null);
      return;
    }
    const bodyError = result.kind === "rejected" ? result.fields.find((item) => item.path === "body") : undefined;
    if (bodyError) return showError(bodyError.message);
    setSending(false);
    if (result.kind === "unconfirmed") {
      setNotice("書き込みの結果を確認できませんでした。内容を変えずにもう一度送信すると、同じ書き込みとして確認できます。");
    } else if (result.code === "STATE_CONFLICT" || result.status === 404) {
      setNotice("チャンネルが非表示または削除されたため、書き込めません。");
      onClosed();
    } else if (result.code === "PROFILE_WRITE_RESTRICTED") {
      setNotice("プロフィールが非表示のため、書き込めません。");
    } else if ([401, 403].includes(result.status)) {
      setNotice("現在書き込めません。ログイン状態や権限を確認してください。");
    } else {
      setNotice("書き込めませんでした。時間をおいてもう一度お試しください。");
    }
  }

  return (
    <form ref={form} className={cx(styles.composer, anonymous && styles.composerAnon)} method="post" noValidate onSubmit={submit}
      aria-label={`#${channelName} に書き込む`} aria-busy={sending}>
      {notice ? <p className={styles.composerNotice} role="alert">{notice}</p> : null}
      {anonymous && !alias && aliasFailed ? (
        <div className={styles.composerNotice} role="alert">
          <p>匿名の記号を確認できませんでした。匿名のままでは、確認できるまで送信できません。</p>
          <Button type="button" variant="secondary" compact onClick={() => {
            // 押したボタンは消えるため、フォーカスを入力欄へ移す。
            field.current?.focus();
            void reserve();
          }}>もう一度確認する</Button>
        </div>
      ) : null}
      {/* 見える見出しは置かない（承認者の指示による §8.2 の例外）。読み上げ用の見出しと、文字数の上限の説明だけを付ける。 */}
      <label htmlFor={`${id}-body`}><VisuallyHidden>#{channelName} に書き込む</VisuallyHidden></label>
      <div className={styles.composerRow}>
        {canBeAnonymous ? (
          <button type="button" role="switch" aria-checked={anonymous} className={styles.switch} onClick={toggle}>
            匿名
            <span className={styles.switchTrack} aria-hidden="true"><span className={styles.switchThumb} /></span>
            <span className={styles.switchState} aria-hidden="true">{anonymous ? "オン" : "オフ"}</span>
          </button>
        ) : null}
        <TextArea ref={field} id={`${id}-body`} name="body" rows={1} value={value} readOnly={sending} className={styles.composerInput}
          aria-invalid={error ? true : undefined}
          aria-describedby={[`${id}-limit`, anonymous ? `${id}-anonymous` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ")}
          onChange={(event) => {
            setValue(event.target.value);
            setError("");
            fit();
          }} />
        <Button type="submit" compact pill className={styles.send} pending={sending || (anonymous && !alias)}>
          {sending ? "送信中…" : "送信"}
        </Button>
      </div>
      <VisuallyHidden id={`${id}-limit`}>{channelCommentMaxLength}文字以内</VisuallyHidden>
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      <div className={styles.composerFoot}>
        {/* 匿名をオンにしたときに記号を読み上げられるよう、枠はいつも置いておく。 */}
        <p id={`${id}-anonymous`} className={styles.composerHint} role="status">
          {!anonymous ? "" : alias
            ? `「匿名#${alias}」として書き込みます。表示名は出ません。管理者は書き手を確認できます。`
            : aliasFailed ? "" : "匿名の記号を確認しています…"}
        </p>
        {length > counterFrom ? (
          <p className={cx(styles.counter, length > channelCommentMaxLength && styles.counterOver)}>
            {length} / {channelCommentMaxLength}
          </p>
        ) : null}
      </div>
    </form>
  );
}
