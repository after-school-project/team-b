"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui";
import styles from "./review.module.css";
import type { outcomeMessage } from "./submit-outcome";

export type OutcomeAlertMessage = ReturnType<typeof outcomeMessage>;

/** 操作が確定しなかったとき（競合・失敗）の案内。出したときにフォーカスを移し、競合では最新の内容を読み込む操作を置く。 */
export function OutcomeAlert({ alert }: { alert: OutcomeAlertMessage | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (alert) box.current?.focus();
  }, [alert]);
  if (!alert) return null;
  return (
    <div ref={box} className={styles.alert} role="alert" tabIndex={-1}>
      <p>{alert.message}</p>
      {alert.reload ? (
        <Button type="button" variant="secondary" onClick={() => window.location.reload()}>最新の内容を読み込む</Button>
      ) : null}
    </div>
  );
}
