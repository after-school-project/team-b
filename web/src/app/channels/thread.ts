import type { ChannelCommentView } from "@/channels/views";

/** 表示中の書き込み（古い順）。`snapshot` は、もとにしたサーバーの取得結果。 */
export type Thread = {
  snapshot: CommentPage;
  items: ChannelCommentView[];
  /** さらに古い書き込みのカーソル。なければ null。 */
  nextCursor: string | null;
};

/** サーバーが返した1ページ分（新しい順）。 */
export type CommentPage = { items: ChannelCommentView[]; nextCursor: string | null };

/** 同じ書き込みの2つの内容のうち、新しいほう。削除は元に戻らないため、遅れて届いた削除前の内容で上書きしない。 */
function newer(shown: ChannelCommentView, incoming: ChannelCommentView): ChannelCommentView {
  if (shown.publicationState === "deleted") return shown;
  return shown.version !== null && incoming.version !== null && shown.version > incoming.version ? shown : incoming;
}

/** 書き込みを加える。すでに表示しているものは新しい内容に差し替え、古い順に並べる。 */
export function mergeComments(shown: ChannelCommentView[], incoming: ChannelCommentView[]): ChannelCommentView[] {
  const merged = new Map(shown.map((item) => [item.id, item]));
  for (const item of incoming) {
    const current = merged.get(item.id);
    merged.set(item.id, current ? newer(current, item) : item);
  }
  return [...merged.values()].sort((a, b) => a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1
    : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function threadOf(page: CommentPage): Thread {
  return { snapshot: page, items: mergeComments([], page.items), nextCursor: page.nextCursor };
}

/**
 * 画面の再取得で届いた最新のページを、表示中の書き込みに反映する。読み込み済みの古い書き込みは残す。
 * 届いたページと表示中の書き込みが1件も重ならず、届いたページに続きがあるときは、間が抜けているため最新のページからやり直す。
 */
export function refreshThread(thread: Thread, page: CommentPage): Thread {
  const known = new Set(thread.items.map(({ id }) => id));
  if (page.nextCursor !== null && !page.items.some(({ id }) => known.has(id))) return threadOf(page);
  return { snapshot: page, items: mergeComments(thread.items, page.items), nextCursor: thread.nextCursor };
}
