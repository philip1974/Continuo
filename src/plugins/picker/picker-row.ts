// 命令面板 / Quick Open 列表行的共享样式。
//
// 弹窗内容区背景是 --md-surface-container-high(= bg-hover),选中行若用 bg-hover 与背景计算值完全相同,看不出
// 选中项。选中行:accent 低透明度底 + 左侧 accent 竖条(VSCode Quick Input 的选中行同样是明显的强调底色);竖条
// 对弹窗背景两主题均 ≥ 3:1(规范见 src/__tests__/picker-shared/)。未选中行占同宽透明边,切换选中不跳动;
// 鼠标悬停用更淡的 accent 底(bg-hover 在弹窗上同样不可见)。
//
// 行内次要文字(命令分类前缀 / 文件相对路径):常态用 text-fg-dim(对弹窗背景两主题 ≥ 4.5);但叠到 accent 底上
// fg-dim 会跌破 AA(选中 亮 4.05 / 暗 3.20,悬停 暗 3.58),选中 / 悬停时改用 text-fg-muted(选中 6.25 / 5.97,
// 悬停 6.68 / 6.69)。悬停态靠行上的 group + group-hover: 联动。

const PICKER_ROW_BASE_CLASS_NAME =
  'group flex cursor-pointer items-center gap-2 border-l-2 px-3 text-xs';
const PICKER_ROW_SELECTED_CLASS_NAME =
  `${PICKER_ROW_BASE_CLASS_NAME} border-accent bg-accent/15 text-fg`;
const PICKER_ROW_IDLE_CLASS_NAME =
  `${PICKER_ROW_BASE_CLASS_NAME} border-transparent text-fg-muted hover:bg-accent/10`;

export function pickerRowClassName(selected: boolean): string {
  return selected ? PICKER_ROW_SELECTED_CLASS_NAME : PICKER_ROW_IDLE_CLASS_NAME;
}

/**
 * 树(搜索结果 / 大纲)里的选中行:树容器带 data-selection-tree。树是活动列表(焦点在树内 / 右键菜单开着)时同 picker 选中行;
 * 否则非活动选中色 bg-hover、不画 accent 竖条(VSCode list.inactiveSelectionBackground;焦点轮廓只在列表 :focus 下画)。
 * 弹层 picker(Quick Open 等)输入框始终获焦,仍用 pickerRowClassName。
 */
const TREE_ROW_SELECTED_CLASS_NAME =
  `${PICKER_ROW_BASE_CLASS_NAME} border-transparent bg-hover text-fg tree-active:border-accent tree-active:bg-accent/15`;

export function treeRowClassName(selected: boolean): string {
  return selected ? TREE_ROW_SELECTED_CLASS_NAME : PICKER_ROW_IDLE_CLASS_NAME;
}

export function pickerRowSecondaryClassName(selected: boolean): string {
  return selected ? 'text-fg-muted' : 'text-fg-dim group-hover:text-fg-muted';
}

/**
 * 行内命中字符(<mark>)样式,VSCode Quick Input 的 list.highlightForeground + 加粗:匹配色 text-list-highlight
 *(Continuo 自有 --md-list-highlight,对弹窗底 / 选中 / 悬停行两主题 ≥ 4.5)、背景透明(覆盖 UA 的 mark 黄底)。
 * 强制颜色下改下划线(src/styles/forced-colors.css)。
 */
export const PICKER_MATCH_CLASS_NAME = 'bg-transparent font-semibold text-list-highlight';
