// 动画 token 集中地。变更需对应改 BDD spec(src/__tests__/animation-contracts/)。

export const tabIndicatorLayoutId = (groupId: string) => `tab-indicator-${groupId}`;

// PanelMount 进场配置:220ms + 自定 ease(VSCode/macOS 果冻 ease)。
export const PANEL_MOUNT_TRANSITION = {
  duration: 0.22,
  ease: [0.32, 0.72, 0, 1] as [number, number, number, number],
};
// 只淡入 / 淡出,不缩放、不位移:面板里是编辑器 / 终端等按布局测量的视图,祖先 CSS 变换让屏幕矩形与布局像素不一致,
// 曾致重启恢复 / 稳定视口 / ⌘↓ 的位置偏移(VSCode 编辑器进场也没有缩放)。
export const PANEL_MOUNT_INITIAL = { opacity: 0 };
export const PANEL_MOUNT_ANIMATE = { opacity: 1 };
export const PANEL_MOUNT_EXIT = { opacity: 0 };

// wrap-panel-close 拦截 api.close() 后等多久才真 close,要与 PANEL_MOUNT_TRANSITION
// 的 duration(秒)对齐,转毫秒。
export const EXIT_DURATION_MS = Math.round(PANEL_MOUNT_TRANSITION.duration * 1000);

// SharedTab indicator spring(高频小元素,弹一下更灵敏)。
export const TAB_INDICATOR_SPRING = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 35,
};
