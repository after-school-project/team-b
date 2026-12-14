"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { reportTargetLabels } from "@/reports/labels";
import { ReportDialog, type ReportTarget } from "./ReportDialog";

/**
 * 通報ダイアログ（MD-01）を開くボタン。ユーザープロフィール詳細（GE-03）が使う。
 * Q&A詳細（QA-02）は「その他の操作」（…）のメニューから `ReportDialog` を開く。GE-03 も作り直すとき（#138）に同じ形にする。
 */
export function ReportButton({ type, id, label, kind = reportTargetLabels[type] }: {
  type: ReportTarget; id: string; label: string; kind?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>{kind}を通報</Button>
      <ReportDialog open={open} onClose={() => setOpen(false)} type={type} id={id} label={label} kind={kind} />
    </>
  );
}
