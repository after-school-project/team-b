import type { SVGProps } from "react";

/*
 * SVG を直接書いたアイコン（docs/DESIGN.md §8.7）。線の太さと角の形をそろえ、色は currentColor で文字色に合わせる。
 * アイコンは読み上げない（aria-hidden）。意味は隣の文字かボタンの名前で伝える。足りないアイコンはこのファイルに追加する。
 */

export type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 24, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export const BellIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 9.5a6 6 0 0 1 12 0c0 4.2 1.4 6 2 6.5H4c.6-.5 2-2.3 2-6.5Z" />
    <path d="M10 19.5a2.1 2.1 0 0 0 4 0" />
  </Icon>
);

export const UserIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="12" cy="8.5" r="3.75" />
    <path d="M4.75 20c.9-3.6 3.8-5.5 7.25-5.5s6.35 1.9 7.25 5.5" />
  </Icon>
);

export const MenuIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icon>
);

export const CloseIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);

export const ChevronLeftIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="m14.5 6-6 6 6 6" />
  </Icon>
);

export const ChevronRightIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="m9.5 6 6 6-6 6" />
  </Icon>
);

export const ArrowRightIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M5 12h14M13.5 6.5 19 12l-5.5 5.5" />
  </Icon>
);

export const ArrowDownIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 5v14M6.5 13.5 12 19l5.5-5.5" />
  </Icon>
);

export const ArrowLeftIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M19 12H5M10.5 6.5 5 12l5.5 5.5" />
  </Icon>
);

export const SearchIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="11" cy="11" r="6.25" />
    <path d="m15.75 15.75 4 4" />
  </Icon>
);

export const PlusIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const CheckIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);

export const EyeIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.75 12S6.25 5.75 12 5.75 21.25 12 21.25 12 17.75 18.25 12 18.25 2.75 12 2.75 12Z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

export const EyeOffIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 4l16 16" />
    <path d="M9.9 6.05A9.6 9.6 0 0 1 12 5.75C17.75 5.75 21.25 12 21.25 12a16.6 16.6 0 0 1-2.9 3.6M6.1 7.9A16.4 16.4 0 0 0 2.75 12S6.25 18.25 12 18.25a9.3 9.3 0 0 0 4.1-.95" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  </Icon>
);

export const ChatIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6.75 4.75h10.5a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2H11l-4.25 3.5v-3.5a2 2 0 0 1-2-2v-7.5a2 2 0 0 1 2-2Z" />
  </Icon>
);

/** その他の操作（横に3つの点）。 */
export const MoreIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="5.5" cy="12" r="1.25" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.25" fill="currentColor" stroke="none" />
    <circle cx="18.5" cy="12" r="1.25" fill="currentColor" stroke="none" />
  </Icon>
);

/** 日付（イベントの日時）。 */
export const CalendarIcon = (props: IconProps) => (
  <Icon {...props}>
    <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
    <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
  </Icon>
);

/** 時刻。 */
export const ClockIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="8.25" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
);

/** 場所（イベントの開催場所）。 */
export const PinIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 20.5s-6.25-5.6-6.25-10.25a6.25 6.25 0 0 1 12.5 0C18.25 14.9 12 20.5 12 20.5Z" />
    <circle cx="12" cy="10.25" r="2.25" />
  </Icon>
);

/** オンライン（参加方法）。 */
export const MonitorIcon = (props: IconProps) => (
  <Icon {...props}>
    <rect x="3.75" y="4.75" width="16.5" height="11" rx="1.75" />
    <path d="M9 19.25h6M12 15.75v3.5" />
  </Icon>
);

/** 外部サイトへのリンク（新しいタブで開く）。 */
export const ExternalLinkIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M13.5 4.75h5.75v5.75M19.25 4.75 11 13" />
    <path d="M17.25 13.5v4.25a1.5 1.5 0 0 1-1.5 1.5H6.25a1.5 1.5 0 0 1-1.5-1.5V8.25a1.5 1.5 0 0 1 1.5-1.5h4.25" />
  </Icon>
);

/** 職種（プロフィール）。 */
export const BriefcaseIcon = (props: IconProps) => (
  <Icon {...props}>
    <rect x="3.75" y="7.25" width="16.5" height="12" rx="2" />
    <path d="M9 7.25V5.5a1.25 1.25 0 0 1 1.25-1.25h3.5A1.25 1.25 0 0 1 15 5.5v1.75M3.75 12.5h16.5" />
  </Icon>
);

/** 学科・年度（プロフィール）。 */
export const GraduationIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="m2.75 9.5 9.25-4.75 9.25 4.75L12 14.25 2.75 9.5Z" />
    <path d="M6.75 11.6v4.15c1.4 1.3 3.15 2 5.25 2s3.85-.7 5.25-2V11.6M21.25 9.5v5" />
  </Icon>
);

/** 関心分野（プロフィール）。 */
export const SparkleIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 3.75c.55 3.9 2.35 5.7 6.25 6.25-3.9.55-5.7 2.35-6.25 6.25-.55-3.9-2.35-5.7-6.25-6.25 3.9-.55 5.7-2.35 6.25-6.25Z" />
    <path d="M18.5 15.5c.25 1.55.95 2.25 2.5 2.5-1.55.25-2.25.95-2.5 2.5-.25-1.55-.95-2.25-2.5-2.5 1.55-.25 2.25-.95 2.5-2.5Z" />
  </Icon>
);

/** チャンネル（#）。 */
export const HashIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M9.5 4.5 7.5 19.5M16.5 4.5l-2 15M5 9h14.5M4.5 15H19" />
  </Icon>
);

/** 情報（チャンネルの情報など）。 */
export const InfoIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="8.25" />
    <path d="M12 11v5M12 8h.01" />
  </Icon>
);
