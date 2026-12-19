import type { Metadata } from "next";
import type { ScreenSearchParams } from "@/auth/screen";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ChannelsScreen } from "./channels-screen";
import styles from "./channels.module.css";

export const metadata: Metadata = { title: "チャンネル" };

/** CH-01 チャンネル一覧（docs/DESIGN.md §9.22）。幅960px以上では、チャンネルを選ぶまで右に案内を出す。 */
export default async function ChannelsPage({ searchParams }: { searchParams: Promise<ScreenSearchParams> }) {
  const screen = await requireAppScreen("/channels", await searchParams);
  return (
    <ChannelsScreen screen={screen} now={new Date().toISOString()}>
      <p className={styles.pickHint}>左の一覧からチャンネルを選んでください。</p>
    </ChannelsScreen>
  );
}
