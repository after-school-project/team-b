/** 開催形式と、形式ごとの必須項目。サーバーの入力検証と画面のフォームで共有する（画面からも読み込むため依存を持たない）。 */
export const eventFormats = ["in_person", "online", "hybrid"] as const;
export type EventFormat = (typeof eventFormats)[number];

/** 対面は会場、オンラインは参加方法、ハイブリッドは両方が必須（API設計書 §9）。 */
export const requiredPlaceFields = {
  in_person: ["venue"],
  online: ["participationInfo"],
  hybrid: ["venue", "participationInfo"],
} as const satisfies Record<EventFormat, readonly ("venue" | "participationInfo")[]>;
