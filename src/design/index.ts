// design 基础组件层(源自已废弃的 Nous shell-ui,现由本仓库维护,不再同步)。
// Token 来源:src/styles/design-tokens.css(--md-* / --wm-*)

export { Badge, type BadgeProps, type BadgeSize, type BadgeVariant } from './Badge';
export {
  Button,
  type ButtonProps,
  type ButtonVariant,
  type ButtonSize,
} from './Button';
export {
  IconButton,
  type IconButtonProps,
  type IconButtonSize,
} from './IconButton';
export { KeyCap, type KeyCapProps } from './KeyCap';
export {
  NavRailButton,
  type NavRailButtonProps,
} from './NavRailButton';
export {
  MenuItem,
  type MenuItemProps,
  type MenuItemVariant,
} from './MenuItem';
export {
  TabNav,
  TabNavItem,
  type TabNavProps,
  type TabNavItemProps,
  type TabCloseSource,
} from './TabNav';
export {
  SegmentedControl,
  type SegmentedControlProps,
  type SegmentedControlOption,
  type SegmentedControlSize,
} from './SegmentedControl';
export { Card, type CardProps, type ChatCardTone } from './Card';
export { EmptyState, type EmptyStateProps } from './EmptyState';
export {
  Input,
  type InputProps,
  type InputVariant,
  type InputSize,
} from './Input';
export {
  Modal,
  getTopModalContent,
  hasOpenModal,
  subscribeOpenModals,
  type ModalProps,
} from './Modal';
export { ProgressBar, useDelayedActive, type ProgressBarProps } from './ProgressBar';
export { ScrollArea, type ScrollAreaProps } from './ScrollArea';
export { Separator, type SeparatorProps } from './Separator';
export { Spinner, type SpinnerProps, type SpinnerSize } from './Spinner';
export { Switch, type SwitchProps } from './Switch';
export { Tabs, type TabsProps, type TabItem } from './Tabs';
export { TruncateStart, type TruncateStartProps } from './TruncateStart';
