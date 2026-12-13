/*
 * 共通UI部品。見た目はこのディレクトリーの CSS Modules とデザイントークン（app/globals.css）だけで決める。
 * 使い方は docs/DESIGN.md「8. 共通コンポーネント」「12. 実装・更新ルール」を参照する。
 * アイコンは components/icons/Icons、学校のロゴは components/app-shell/SchoolLogo から読み込む。
 */
export { Avatar, avatarTone } from "./Avatar";
export type { AvatarProps } from "./Avatar";
export { Button, buttonClassName } from "./Button";
export type { ButtonProps, ButtonStyleOptions, ButtonVariant } from "./Button";
export { Card, cardClassName } from "./Card";
export type { CardProps } from "./Card";
export { ChoiceChips } from "./ChoiceChips";
export type { ChoiceChipOption, ChoiceChipsProps } from "./ChoiceChips";
export {
  controlClassName,
  Field,
  fieldClassName,
  FieldError,
  FieldHint,
  FieldLabel,
  FieldLegend,
  Select,
  TextArea,
  TextInput,
} from "./Field";
export type { FieldLabelProps, FieldLegendProps, FieldMessageProps, FieldProps } from "./Field";
export { FilterDisclosure } from "./FilterDisclosure";
export type { FilterDisclosureProps } from "./FilterDisclosure";
export { PageHeader, pageTitleClassName, SectionHeading } from "./Heading";
export type { PageHeaderProps, SectionHeadingProps } from "./Heading";
export { MenuButton, MenuLink, MoreMenu } from "./MoreMenu";
export type { MenuButtonProps, MoreMenuProps } from "./MoreMenu";
export { Pager } from "./Pager";
export type { PagerProps } from "./Pager";
export { StatusBadge, statusBadgeClassName } from "./StatusBadge";
export type { StatusBadgeOptions, StatusBadgeProps, StatusTone } from "./StatusBadge";
export { VisuallyHidden } from "./VisuallyHidden";
