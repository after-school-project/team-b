import { useRouter } from "next/navigation";
import { useState } from "react";
import { isAppPath, targetStateNotes } from "./labels";

export type OpenTargetError = { message: string; reload: boolean };

type OpenTargetOptions = {
  /** 確認を始めるとき（前の案内を消すなど）。 */
  onStart?: () => void;
  /** 移動できなかったとき。一覧を再取得する場合は、その前に呼ぶ。 */
  onFailure?: (error: OpenTargetError) => void;
};

/**
 * 通知の対象を開く（通知一覧 GE-06・ホーム GE-01 の「最新の通知」）。
 * 押したときに API-NT-04 で現在の権限と対象の状態を確認し、遷移できる場合だけ移動する。開いただけでは既読にしない。
 * 一覧の表示後に対象の状態が変わっていた場合は、状態案内を示して画面を再取得する。
 */
export function useOpenNotificationTarget(notificationId: string, { onStart, onFailure }: OpenTargetOptions = {}) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<OpenTargetError | null>(null);

  async function open() {
    if (opening) return;
    setError(null);
    onStart?.();
    setOpening(true);
    let failure: OpenTargetError;
    try {
      const response = await fetch(`/api/v1/notifications/${encodeURIComponent(notificationId)}/target`, { cache: "no-store" });
      const body = await response.json().catch(() => null) as { data?: { state?: unknown; path?: unknown } } | null;
      if (response.ok && body?.data?.state === "available" && isAppPath(body.data.path)) {
        router.push(body.data.path);
        return;
      }
      failure = openFailure(response.status, body?.data?.state);
    } catch {
      failure = { message: "通知の対象を確認できませんでした。時間をおいてもう一度お試しください。", reload: false };
    }
    setOpening(false);
    setError(failure);
    onFailure?.(failure);
    if (failure.reload) router.refresh();
  }

  return { opening, error, open };
}

function openFailure(status: number, state: unknown): OpenTargetError {
  if (status >= 200 && status < 300 && typeof state === "string" && state in targetStateNotes) {
    return { message: targetStateNotes[state as keyof typeof targetStateNotes], reload: true };
  }
  if (status === 401) return { message: "ログイン状態を確認できませんでした。再読み込みしてください。", reload: true };
  if (status === 403 || status === 404) {
    return { message: "この通知を表示できなくなりました。一覧を更新しました。", reload: true };
  }
  return { message: "通知の対象を確認できませんでした。時間をおいてもう一度お試しください。", reload: false };
}
