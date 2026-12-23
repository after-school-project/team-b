import type { Metadata } from "next";
import { resolveReturnTo } from "@/auth/return-to";
import { EntryLayout } from "./entry-layout";
import LoginForm from "./login-form";

export const metadata: Metadata = {
  title: "ログイン | After School Project",
};

type LoginPageProps = {
  searchParams: Promise<{ returnTo?: string | string[] }>;
};

/** ログイン画面（AU-01。docs/DESIGN.md §9.1）。 */
export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const returnTo = Array.isArray(params.returnTo) ? "/" : resolveReturnTo(params.returnTo);

  return (
    <EntryLayout>
      {/* 見出しは、仮パスワードの変更が必要なときに「パスワードの変更」へ切り替えるため、フォームと一緒に描画する。 */}
      <LoginForm returnTo={returnTo} />
    </EntryLayout>
  );
}
