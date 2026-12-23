"use client";

import { useKeyedRequest } from "@/app/use-keyed-request";
import { submitOutcome, type SubmitOutcome } from "./submit-outcome";

/** 管理操作の送信。確定した場合は、結果の状態が `states` のどれかであることまで確認する。 */
export function useSubmission<State extends string>(url: string, states: readonly State[], method: "POST" | "PATCH" = "POST") {
  return useKeyedRequest<SubmitOutcome<State>>(url, (status, body) => submitOutcome(status, body, states), method);
}
