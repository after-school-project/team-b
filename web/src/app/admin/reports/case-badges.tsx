import { StatusBadge, type StatusTone } from "@/components/ui";
import { caseStatusLabels } from "@/reports/labels";

const statusTones = {
  unhandled: "warning",
  in_progress: "info",
  closed: "success",
} satisfies Record<keyof typeof caseStatusLabels, StatusTone>;

export function CaseBadges({ status, handoffPending, schoolOnly, priority }: {
  status: keyof typeof caseStatusLabels;
  handoffPending: boolean;
  schoolOnly: boolean;
  priority: string;
}) {
  return (
    <>
      <StatusBadge tone={statusTones[status]}>{caseStatusLabels[status]}</StatusBadge>
      {handoffPending ? <StatusBadge tone="warning">引継ぎ待ち</StatusBadge> : null}
      {schoolOnly ? <StatusBadge tone="info">学校専用</StatusBadge> : null}
      {priority === "high" ? <StatusBadge tone="danger">優先度 高</StatusBadge> : null}
    </>
  );
}
