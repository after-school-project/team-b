import Markdown, { type Components, type Options } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import type { ReactElement } from "react";
import { exceedsParseLimits, exceedsTreeLimits, linkHref, walkMarkdown, type MarkdownNode } from "@/markdown/restricted-markdown";
import styles from "./RestrictedMarkdown.module.css";

type HeadingLevel = 2 | 3 | 4;

export type RestrictedMarkdownProps = {
  /** 制限Markdownの本文。 */
  source: string;
  /** 本文の `#` を表示する見出しの階層。画面の見出し階層に合わせる。 */
  headingLevel?: HeadingLevel;
  /** 段落内の通常の改行も表示する。 */
  preserveParagraphLineBreaks?: boolean;
};

/** 表示を許可する要素。画像・水平線・生HTMLなど、ここにない要素は取り除く。 */
const allowedElements = [
  "p", "br", "h2", "h3", "h4", "h5", "h6", "em", "strong", "ul", "ol", "li", "blockquote", "pre", "code", "a",
];

/** 許可する要素・属性・URLだけを列挙する。rehype-sanitize の既定値は使わない。 */
const schema: Parameters<typeof rehypeSanitize>[0] = {
  tagNames: allowedElements,
  attributes: { a: ["href"], ol: ["start"] },
  protocols: { href: ["http", "https"] },
  ancestors: {},
  clobber: [],
  required: {},
  strip: ["script", "style"],
};

const components: Components = {
  a: ({ href, children }) => href
    ? <a href={href} rel="nofollow noopener noreferrer">{children}</a>
    : <>{children}</>,
};

function preserveLineBreaks(paragraph: MarkdownNode) {
  for (const { node } of walkMarkdown(paragraph)) {
    if (!node.children) continue;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text" || !child.value?.includes("\n")) return [child];
      // Markdown がすでに解析した明示改行は break ノードなので、そのまま残す。
      return child.value.split("\n").flatMap((value, index): MarkdownNode[] =>
        index === 0 ? [{ type: "text", value }] : [{ type: "break" }, { type: "text", value }]);
    });
  }
}

function checkAndAdjust(headingLevel: HeadingLevel, preserveParagraphLineBreaks: boolean) {
  return () => (root: MarkdownNode) => {
    if (exceedsTreeLimits(root)) throw new RangeError("制限Markdownの上限を超えています。");
    const definitions = new Map<string, string>();
    for (const { node } of walkMarkdown(root)) {
      // 描画の処理（mdast-util-to-hast）と同じく、大文字にした名前が同じ定義は最初のものを使う。
      const name = node.identifier?.toUpperCase();
      if (node.type === "definition" && !definitions.has(name!)) definitions.set(name!, node.url!);
    }
    for (const { node } of walkMarkdown(root)) {
      if (node.type === "heading") node.depth = Math.min(6, node.depth! + headingLevel - 1);
      if (preserveParagraphLineBreaks && node.type === "paragraph") preserveLineBreaks(node);
      const url = node.type === "link" ? node.url
        : node.type === "linkReference" ? definitions.get(node.identifier!.toUpperCase()) : undefined;
      // 描画の処理がURLを書き換えた後のhrefを、検証と同じURLで置き換える。許可しないURLは空にしてリンクにしない。
      if (url !== undefined) node.data = { hProperties: { href: linkHref(url) ?? "" } };
    }
  };
}

/** 上限を超える本文では null を返す。 */
function renderMarkdown(value: string, headingLevel: HeadingLevel, preserveParagraphLineBreaks: boolean): ReactElement | null {
  try {
    if (exceedsParseLimits(value)) return null;
    // 解析中の失敗をここで受け止めるため、要素ではなく関数として呼ぶ（Markdown はフックを使わない同期の関数）。
    return Markdown({
      children: value,
      allowedElements,
      components,
      rehypePlugins: [[rehypeSanitize, schema]],
      remarkPlugins: [checkAndAdjust(headingLevel, preserveParagraphLineBreaks)] as unknown as Options["remarkPlugins"],
      skipHtml: true,
      urlTransform: (url, key) => key === "href" ? linkHref(url) : undefined,
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * Q&Aの本文の表示（画面遷移・状態遷移設計書 §3）。保存時に検証済みの本文でも、許可外の要素とURLをここで取り除く。
 * 上限を超える本文は、解析せずに文字のまま表示する。
 */
export function RestrictedMarkdown({ source, headingLevel = 3, preserveParagraphLineBreaks = false }: RestrictedMarkdownProps) {
  const body = renderMarkdown(source, headingLevel, preserveParagraphLineBreaks);
  return body ? <div className={styles.body}>{body}</div> : <div className={styles.plain}>{source}</div>;
}
