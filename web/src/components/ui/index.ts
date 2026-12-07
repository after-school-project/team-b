/*
 * 共通UI部品。見た目はこのディレクトリーの CSS Modules とデザイントークン（app/globals.css）だけで決める。
 * 使い方は docs/DESIGN.md「8. 共通コンポーネント」「12. 実装・更新ルール」を参照する。
 */
export { Button, buttonClassName } from "./Button";
export type { ButtonProps, ButtonStyleOptions, ButtonVariant } from "./Button";
export { Card, cardClassName } from "./Card";
export type { CardProps } from "./Card";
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
export type { ControlOptions, FieldLabelProps, FieldLegendProps, FieldMessageProps, FieldProps } from "./Field";
export { PageHeader, pageTitleClassName, SectionHeading } from "./Heading";
export type { PageHeaderProps, SectionHeadingProps } from "./Heading";
export { StatusBadge, statusBadgeClassName } from "./StatusBadge";
export type { StatusBadgeOptions, StatusBadgeProps, StatusTone } from "./StatusBadge";
