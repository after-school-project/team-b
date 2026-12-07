import { statusBadgeClassName } from "@/components/ui";

export { holdingLabels, originLabels } from "../../events/labels";

export const requestKindLabels = { new: "新規申請", edit: "編集申請" } as const;
export const reviewLabels = { pending: "承認待ち", approved: "承認済み", rejected: "却下済み", withdrawn: "取り下げ済み" } as const;
export const publicationLabels = { public: "公開中", hidden: "強制非表示", unpublished: "未公開" } as const;
export const reviewBadge = { pending: statusBadgeClassName("warning"), approved: statusBadgeClassName("success"), rejected: statusBadgeClassName("danger"),
  withdrawn: statusBadgeClassName("info") };
export const publicationBadge = { public: statusBadgeClassName("success"), hidden: statusBadgeClassName("warning"), unpublished: statusBadgeClassName("info") };
export const holdingBadge = { scheduled: statusBadgeClassName("success"), ended: statusBadgeClassName("info"), cancelled: statusBadgeClassName("danger") };
