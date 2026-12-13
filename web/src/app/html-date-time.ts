/**
 * `<time datetime>` 用の値。HTML の日時は小数秒が3桁までのため、API・DB のマイクロ秒精度の値
 * （例：`2026-12-13T10:00:00.123456Z`）をミリ秒に丸めた UTC の ISO 形式にする。
 * 表示・判定には使わない。
 */
export function htmlDateTime(value: string) {
  return new Date(value).toISOString();
}
