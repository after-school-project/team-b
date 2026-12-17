"use client";

import { useEffect } from "react";

/**
 * 一覧と同じパスのまま開く詳細（`?user=`・`?logId=`・`?review=`）で、開いたときに見出しへフォーカスを移す。
 * 一覧で押したリンクがなくなり、フォーカスの位置が失われるため。
 */
export function TitleFocus({ targetId }: { targetId: string }) {
  useEffect(() => document.getElementById(targetId)?.focus(), [targetId]);
  return null;
}
