// 文件树行的键盘焦点表现(设计系统):去掉浏览器默认焦点环(macOS 下是系统强调色的橙 / 蓝框),
// 改为 :focus-visible 时 1px 内嵌 --md-focus-ring 轮廓(两主题各有取值,经 @theme inline 暴露为 focus-ring 色)。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileRowClassName } from '../../panels/Explorer/FileRow';

const STATES = [
  { isFocused: false, isSelected: false, isDropTarget: false, isCutMarked: false },
  { isFocused: true, isSelected: true, isDropTarget: false, isCutMarked: false },
  { isFocused: true, isSelected: false, isDropTarget: true, isCutMarked: true },
] as const;

describe('FileRow · 键盘焦点样式', () => {
  it('任何状态:outline-none 去掉浏览器默认焦点环,focus-visible 时显示内嵌 focus-ring 轮廓', () => {
    for (const s of STATES) {
      const cls = fileRowClassName(s).split(' ');
      expect(cls).toContain('outline-none');
      expect(cls).toContain('focus-visible:outline-solid');
      expect(cls).toContain('focus-visible:outline-1');
      expect(cls).toContain('focus-visible:-outline-offset-1');
      expect(cls).toContain('focus-visible:outline-focus-ring');
    }
  });

  // 第 244 轮 B 组:VSCode list.css `.monaco-list.mouse-support .monaco-list-row { cursor: pointer }`。
  it('任何状态:行是手形光标(同 VSCode 列表行)', () => {
    for (const s of STATES) expect(fileRowClassName(s).split(' ')).toContain('cursor-pointer');
  });

  it('focus-ring 色来自 --md-focus-ring(theme.css @theme inline 映射)', () => {
    const theme = readFileSync(path.resolve(__dirname, '../../styles/theme.css'), 'utf8');
    expect(theme).toMatch(/--color-focus-ring:\s*var\(--md-focus-ring\);/);
  });
});

// 第 197 轮 B2:VSCode listWidget —— 列表 :focus 时选中用 activeSelectionBackground、焦点行画 focusOutline;失焦时选中用
// inactiveSelectionBackground、不画焦点轮廓。资源管理器 / 搜索结果 / 大纲三棵树按 tree-active 变体(树容器 data-selection-tree)区分。
describe('选中 / 焦点样式随树是否为活动列表变化', () => {
  const read = (rel: string): string => readFileSync(path.resolve(__dirname, '../..', rel), 'utf8');

  it('资源管理器行:选中非活动 bg-hover、活动 accent/15;焦点竖条只在活动树里画', () => {
    const selected = fileRowClassName({ isFocused: false, isSelected: true, isDropTarget: false, isCutMarked: false }).split(' ');
    expect(selected).toContain('bg-hover');
    expect(selected).toContain('tree-active:bg-accent/15');
    const focused = fileRowClassName({ isFocused: true, isSelected: false, isDropTarget: false, isCutMarked: false }).split(' ');
    expect(focused).not.toContain('border-accent');
    expect(focused).toContain('border-transparent');
    expect(focused).toContain('tree-active:border-accent');
  });

  it('搜索结果 / 大纲选中行:非活动 bg-hover 无竖条、活动 accent/15 + 竖条;弹层 picker 选中行不变', async () => {
    const { treeRowClassName, pickerRowClassName } = await import('../../plugins/picker/picker-row');
    const tree = treeRowClassName(true).split(' ');
    expect(tree).toEqual(expect.arrayContaining(['bg-hover', 'border-transparent', 'tree-active:bg-accent/15', 'tree-active:border-accent']));
    expect(tree).not.toContain('border-accent');
    expect(treeRowClassName(false)).toBe(pickerRowClassName(false));
    expect(pickerRowClassName(true).split(' ')).toEqual(expect.arrayContaining(['border-accent', 'bg-accent/15']));
    for (const rel of ['panels/Search/SearchPanel.tsx', 'panels/Outline/OutlineView.tsx']) {
      const src = read(rel);
      expect(src, rel).toContain('treeRowClassName(selected)');
      expect(src, rel).not.toContain('pickerRowClassName(');
      expect(src, rel).toContain('data-selection-tree=""');
    }
    expect(read('panels/Explorer/FolderTree.tsx')).toContain('data-selection-tree=""');
  });

  // 行为(菜单开着 / 关闭到焦点还原之间 / 空白处根菜单)见 tree-active-menu.spec.tsx
  it('tree-active 变体 = 树容器获焦(focus-within)或树 / 树内行 / 树外层的右键菜单开着(data-menu-open);HC 非活动树选中轮廓改 dotted', () => {
    expect(read('styles/tailwind.css')).toContain(
      '@custom-variant tree-active (:where([data-selection-tree]:is(:focus-within, [data-menu-open], :has([data-menu-open]), [data-menu-open] *)) &);',
    );
    expect(read('styles/high-contrast.css')).toMatch(
      /\[data-selection-tree\]:not\(:focus-within, \[data-menu-open\], :has\(\[data-menu-open\]\), \[data-menu-open\] \*\) \[aria-selected="true"\] \{\s*outline-style: dotted;/,
    );
  });
});
