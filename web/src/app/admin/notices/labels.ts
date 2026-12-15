import type { StatusTone } from "@/components/ui";

type Badge = { text: string; tone: StatusTone };

export const requestKindLabels = { new: "新規申請", edit: "編集申請" } as const;
export const originLabels = { school: "学校公式", alumni: "卒業生投稿" } as const;

/** 審査状況のラベル。 */
export const reviewBadges = {
  pending: { text: "承認待ち", tone: "warning" },
  approved: { text: "承認済み", tone: "success" },
  rejected: { text: "却下済み", tone: "danger" },
  withdrawn: { text: "取り下げ済み", tone: "neutral" },
} satisfies Record<string, Badge>;

/** 公開状態のラベル。 */
export const publicationBadges = {
  public: { text: "公開中", tone: "success" },
  hidden: { text: "強制非表示", tone: "warning" },
  deleted: { text: "削除済み", tone: "neutral" },
  unpublished: { text: "未公開", tone: "neutral" },
} satisfies Record<string, Badge>;
