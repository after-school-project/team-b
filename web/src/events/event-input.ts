import { z } from "zod";
import { confirmed, expectedVersion, isoDateTime, longText, optionalReason, shortText, title } from "@/api/request";
import { ApiError } from "@/api/response";
import { eventFormats, requiredPlaceFields } from "./event-format";
import { jstDayNumber } from "./holding-state";

export const externalUrlMaxLength = 2048;

function fieldIssue(path: string, code: string, message: string) {
  return { code: "custom" as const, path: [path], message, params: { fieldError: { code, message } } };
}

/** 任意の項目。省略は null として保存する（各 content は全フィールドを表し、旧版から引き継がない）。 */
function optional<T extends z.ZodType>(schema: T) {
  return schema.nullable().optional().transform((value) => value ?? null);
}

/**
 * HTTP／HTTPS の絶対URLだけを受け付ける。保存するのは入力した文字列そのものなので、URL の解析で取り除かれる
 * 制御文字（NUL を含む）と、保存できない単独のサロゲートは解析前に拒否する。
 */
const externalUrl = z.string().refine((value) => {
  if ([...value].length > externalUrlMaxLength || value.trim() !== value) return false;
  if (!value.isWellFormed() || /[\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}, {
  params: { fieldError: { code: "invalid_url", message: "外部URLはhttp://またはhttps://で始まる2,048文字以内のURLを入力してください。" } },
});

/**
 * EventContent（API設計書 §5・§9）。日時はタイムゾーン付きの ISO 8601 だけを受け付け、UTC の文字列へそろえる。
 * 開始日が当日以降かどうかはサーバー時刻が必要なため、`assertStartsTodayOrLater` で確定時に確認する。
 */
export const eventContent = z.strictObject({
  title,
  description: longText,
  startsAt: isoDateTime,
  endsAt: optional(isoDateTime),
  format: z.enum(eventFormats),
  venue: optional(shortText),
  participationInfo: optional(shortText),
  externalUrl: optional(externalUrl),
}).superRefine((content, context) => {
  for (const field of requiredPlaceFields[content.format]) {
    if (content[field] === null) {
      context.addIssue(field === "venue"
        ? fieldIssue(field, "required", "開催場所を入力してください。")
        : fieldIssue(field, "required", "参加方法を入力してください。"));
    }
  }
  if (content.endsAt !== null && new Date(content.endsAt) <= new Date(content.startsAt)) {
    context.addIssue(fieldIssue("endsAt", "ends_before_start", "終了日時は開始日時より後にしてください。"));
  }
});

export type EventContentInput = z.output<typeof eventContent>;

export const createEventInput = eventContent;
export const reviseEventInput = z.strictObject({ expectedVersion, content: eventContent });
/** API-EV-09（申請中修正）と API-EV-11（却下後の再申請）。expectedVersion は申請の版。 */
export const eventRequestContentInput = reviseEventInput;
/** API-EV-10（取り下げ）。expectedVersion は申請の版。 */
export const eventRequestWithdrawalInput = z.strictObject({ expectedVersion });
/** API-EV-12（主催者による中止）。expectedVersion は本体の版。中止理由は任意で、省略・空白だけなら null。 */
export const eventCancellationInput = z.strictObject({ expectedVersion, confirmed, reason: optionalReason });

/**
 * 新規申請の開始日は当日（JST）以降。当日の開始時刻を過ぎていても許可する（API設計書 §9、機能要件 EV-04）。
 * `now` は確定時のDB時刻を渡す。
 */
export function assertStartsTodayOrLater(content: Pick<EventContentInput, "startsAt">, now: Date, path = "startsAt") {
  if (jstDayNumber(new Date(content.startsAt)) < jstDayNumber(now)) {
    throw new ApiError("VALIDATION_FAILED", {
      fields: [{ path, code: "starts_before_today", message: "開始日は今日以降の日付にしてください。" }],
    });
  }
}
