import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { userId as userIdSchema } from "@/api/request";
import { ApiError } from "@/api/response";
import type { ScreenSearchParams } from "@/auth/screen";
import { AppShell } from "@/components/app-shell/AppShell";
import { requireAppScreen } from "@/components/app-shell/screen";
import { ArrowLeftIcon, BriefcaseIcon, GraduationIcon } from "@/components/icons/Icons";
import { Avatar, buttonClassName, StatusBadge, VisuallyHidden } from "@/components/ui";
import { cx } from "@/components/ui/cx";
import { readForScreen } from "@/db/screen-read";
import { loadUserProfile, type HiddenProfile, type PublicProfile } from "@/profile/public-profile";
import { findReportableUser } from "@/reports/target-access";
import styles from "./page.module.css";
import { ProfileActions } from "./profile-actions";

export const metadata: Metadata = { title: "プロフィール" };

const baseRoleLabels: Record<PublicProfile["baseRole"], string> = { student: "在校生", alumni: "卒業生", staff: "学校職員" };

/**
 * GE-03 ユーザープロフィール詳細（docs/DESIGN.md §9.7）。公開を許可された項目だけを表示し、非表示中は状態案内だけを表示する。
 * SNS のプロフィールの形にする。上に空の色の帯、帯に重ねて大きな頭文字のアイコン、その右に操作（本人は編集、
 * ほかの利用者は「その他の操作」の中に通報）、下に名前・自己紹介、職種と学科・年度、関心分野を並べる。
 */
export default async function UserProfilePage({ params, searchParams }: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<ScreenSearchParams>;
}) {
  const { userId } = await params;
  const { viewer, shell } = await requireAppScreen(`/users/${encodeURIComponent(userId)}`, await searchParams);
  if (!userIdSchema.safeParse(userId).success) notFound();

  let profile: PublicProfile | HiddenProfile;
  let canReportAccount: boolean;
  try {
    ({ profile, canReportAccount } = await readForScreen(async (db) => {
      const profile = await loadUserProfile(db, viewer, userId);
      const canReportAccount = profile.state === "public" ? profile.capabilities.canReport
        : Boolean(await findReportableUser(db, viewer.userId, userId, false));
      return { profile, canReportAccount };
    }));
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const own = profile.userId === viewer.userId;
  const hidden = profile.state === "hidden";

  return (
    <AppShell viewer={shell} bleed>
      <div className={styles.page}>
        <p className={styles.topBar}>
          <Link className={styles.back} href="/alumni"><ArrowLeftIcon size={20} />卒業生検索へ</Link>
        </p>

        <article className={styles.profile} aria-labelledby="profile-name">
          <div className={cx(styles.cover, hidden && styles.coverHidden)} aria-hidden="true" />
          <div className={styles.head}>
            <span className={styles.avatar}>
              {profile.state === "hidden"
                ? <span className={styles.withheldAvatar} aria-hidden="true" />
                : <Avatar name={profile.fields.displayName} size="xl" />}
            </span>
            <div className={styles.headActions}>
              {own ? (
                // 編集フォームを開いた状態で表示するときの URL は未決（§14）のため、マイプロフィールを表示の状態で開く。
                <Link className={buttonClassName({ variant: "secondary", compact: true, pill: true })} href="/me/profile">
                  マイプロフィールを編集
                </Link>
              ) : canReportAccount ? (
                <ProfileActions userId={profile.userId}
                  displayName={profile.state === "public" ? profile.fields.displayName : null} />
              ) : null}
            </div>
          </div>
          {profile.state === "hidden" ? <HiddenBody /> : <PublicBody profile={profile} />}
        </article>

        {own ? (
          <p className={styles.ownNote}>
            {hidden
              ? "あなたのプロフィールです。非表示の間は、ほかの利用者に内容は表示されません。"
              : "あなたのプロフィールです。ほかの利用者には、この内容が表示されます。"}
          </p>
        ) : null}
      </div>
    </AppShell>
  );
}

/** 非表示中は状態の案内だけを表示し、表示名・所属・任意項目は出さない（本人が見るときも同じ）。 */
function HiddenBody() {
  return (
    <>
      <h1 id="profile-name" className={styles.name}>プロフィール</h1>
      <div className={styles.withheld}>
        <StatusBadge tone="neutral">非表示</StatusBadge>
        <p>このプロフィールは現在表示できません。</p>
      </div>
    </>
  );
}

function PublicBody({ profile }: { profile: PublicProfile }) {
  const { fields } = profile;
  const bio = fields.optionalFields.bio?.value;
  const occupation = fields.optionalFields.occupation?.value;
  const interests = fields.optionalFields.interests?.value;
  const years = [
    fields.entryYear ? `${fields.entryYear}年度入学` : null,
    fields.graduationYear ? `${fields.graduationYear}年度卒業` : null,
  ].filter(Boolean).join("・");
  const affiliation = [fields.department, years].filter(Boolean).join("　");

  return (
    <>
      <h1 id="profile-name" className={styles.name}>{fields.displayName}</h1>
      <p className={styles.badges}>
        <StatusBadge tone="info">{baseRoleLabels[profile.baseRole]}</StatusBadge>
        {profile.isGraduating ? <StatusBadge tone="info">卒業予定</StatusBadge> : null}
      </p>

      {bio ? <p className={styles.bio}>{bio}</p> : null}

      {/* 職種と学科・年度は、アイコン付きで1行に並べる。項目名は読み上げで伝える。学校職員には学科・年度の登録なしを出さない。 */}
      {occupation || affiliation || profile.baseRole !== "staff" ? (
        <dl className={styles.facts}>
          {occupation ? (
            <div className={styles.fact}>
              <dt><BriefcaseIcon size={18} /><VisuallyHidden>職種</VisuallyHidden></dt>
              <dd>{occupation}</dd>
            </div>
          ) : null}
          {affiliation || profile.baseRole !== "staff" ? (
            <div className={styles.fact}>
              <dt><GraduationIcon size={18} /><VisuallyHidden>学科・年度</VisuallyHidden></dt>
              <dd>{affiliation || "学科・年度の登録なし"}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {interests ? (
        <section className={styles.interests} aria-labelledby="profile-interests">
          <h2 id="profile-interests" className={styles.interestsTitle}>関心分野</h2>
          <p className={styles.interestsText}>{interests}</p>
        </section>
      ) : null}

      {bio || occupation || interests ? null : (
        <p className={styles.empty}>自己紹介・職種・関心分野で公開されている項目はありません。</p>
      )}
    </>
  );
}
