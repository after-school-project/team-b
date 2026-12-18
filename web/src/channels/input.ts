import { z } from "zod";
import { confirmed, expectedVersion, isBlank } from "@/api/request";

/**
 * チャンネルの入力（API設計書 19節「入力」、API-DEC-07）。文字数はUnicodeのコードポイントで数え、
 * NUL・単独のサロゲートを拒否する（3節の共通型と同じ）。
 */

export const channelNameMaxLength = 20;
export const channelDescriptionMaxLength = 100;
export const channelCommentMaxLength = 500;

const storableText = z.string().refine((value) => value.isWellFormed() && !value.includes("\0"));
const lineBreak = /[\r\n\u2028\u2029]/;

function fieldError(code: string, message: string) {
  return { params: { fieldError: { code, message } } };
}

/** チャンネル名。前後空白を除いて1〜20文字、改行なし。 */
export const channelName = storableText.trim()
  .refine((value) => value.length > 0, fieldError("required", "チャンネル名を入力してください。"))
  .refine((value) => [...value].length <= channelNameMaxLength,
    fieldError("too_long", `チャンネル名は${channelNameMaxLength}文字以内で入力してください。`))
  .refine((value) => !lineBreak.test(value), fieldError("line_break", "チャンネル名に改行は使えません。"));

/** 説明。省略・null・空文字列可（空文字列は null に正規化する）、最大100文字、改行なし。 */
export const channelDescription = storableText.trim()
  .refine((value) => [...value].length <= channelDescriptionMaxLength,
    fieldError("too_long", `説明は${channelDescriptionMaxLength}文字以内で入力してください。`))
  .refine((value) => !lineBreak.test(value), fieldError("line_break", "説明に改行は使えません。"))
  .nullish().transform((value) => value ? value : null);

/** コメントの本文。空白のみを拒否、最大500文字のプレーンテキスト。改行は LF へ正規化する。 */
export const channelCommentBody = storableText.transform((value) => value.replace(/\r\n?/g, "\n"))
  .refine((value) => !isBlank(value), fieldError("required", "コメントを入力してください。"))
  .refine((value) => [...value].length <= channelCommentMaxLength,
    fieldError("too_long", `コメントは${channelCommentMaxLength}文字以内で入力してください。`));

/** API-CH-02。anonymous は boolean 必須で、文字列から変換しない。 */
export const channelCreateSchema = z.strictObject({
  name: channelName,
  description: channelDescription,
  anonymous: z.boolean(),
});

/** API-CH-06。 */
export const channelCommentCreateSchema = z.strictObject({ body: channelCommentBody, anonymous: z.boolean() });

/** API-CH-04・07。表示した版番号と、最終確認の `confirmed: true` が必要。 */
export const channelDeletionSchema = z.strictObject({ expectedVersion, confirmed });

/** API-CH-09。入力は空のオブジェクトだけ。 */
export const aliasReservationSchema = z.strictObject({});

/**
 * 名前の重複判定に使うキー（DB・ER設計書 4.1節）。NFKC正規化・前後空白の除去・英字の小文字化をした名前。
 * 全角英字は NFKC で半角になるため、全角・半角と大文字・小文字の違いだけの名前を同じとみなす。
 */
export function channelNameKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}
