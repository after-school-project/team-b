import type { Metadata } from "next";
import { EntryLayout } from "@/app/login/entry-layout";
import { SetupForm } from "./setup-form";

export const metadata: Metadata = {
  title: "パスワードの設定 | After School Project",
  // 設定用リンクのトークンは `#` の後ろにあり送られないが、参照元も一切送らない。
  referrer: "no-referrer",
};

/**
 * パスワードの設定（AU-06。docs/DESIGN.md §9.25）。学校から受け取った設定用リンクで開く、ログイン前の画面。
 * トークンは `#` の後ろに付くためサーバーには届かない。確認と設定は、ブラウザーから本文で送る（API-SET-01・02）。
 */
export default function SetupPage() {
  return (
    <EntryLayout>
      <SetupForm />
    </EntryLayout>
  );
}
