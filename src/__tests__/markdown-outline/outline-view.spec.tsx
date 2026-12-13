// @vitest-environment jsdom
// BDD: markdown-outline 第 4 条(测试环境界面语言为中文)—— 侧栏大纲视图:分区展开、空状态、读屏语义、跟随光标、单击 / 键盘跳转、
// 过滤、菜单(跟随光标 / 排序)、全部折叠、聚焦命令、编辑后重解析、Milkdown 视图。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';

// window:模拟滚轮后的可视窗口 [start, end)(渲染下标经组件的 rangeExtractor);null = 全量渲染
const virt = vi.hoisted(() => ({ scrollToIndex: vi.fn(), window: null as null | { start: number; end: number } }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, rangeExtractor }: { count: number; rangeExtractor?: (r: import('@tanstack/react-virtual').Range) => number[] }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () => {
      const w = virt.window;
      const all = Array.from({ length: count }, (_, i) => i);
      const range = { startIndex: w?.start ?? 0, endIndex: Math.min(w?.end ?? count, count) - 1, overscan: 0, count };
      const indexes = w === null ? all : rangeExtractor ? rangeExtractor(range) : all.slice(range.startIndex, range.endIndex + 1);
      return indexes.map((i) => ({ index: i, start: i * 22, size: 22, key: i }));
    },
    scrollToIndex: virt.scrollToIndex,
  }),
}));

import type { DockviewApi } from 'dockview-react';
import { OutlineSection } from '@/panels/Outline/OutlineView';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { trackGroupMru } from '@/shell/dock/group-mru';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';
import { announcedTexts, resetAnnouncer } from '../_helpers/announced';
import { __resetOutlineStoreForTest, OUTLINE_VIEW_STATES_MAX, useOutlineStore } from '@/panels/Outline/outline-store';
import { focusOutlineView } from '@/panels/Outline/outline-commands';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { navigationHistoryExtension } from '@/panels/Editor/codemirror-navigation-history';
import { navigationStack, resetNavigationHistory } from '@/panels/Editor/navigation-history';
import { retainedMarkdownParseKey } from '@/panels/Editor/markdown-symbols';
import { cachedMarkdownOutline } from '@/panels/Editor/markdown-outline-model';
import {
  __resetMarkdownOutlineForTest,
  registerMarkdownOutline,
  type MarkdownOutlineHandle,
} from '@/panels/Editor/markdown-outline-registry';

const MD = '/w/notes.md';
const DOC = [
  '# Intro', //       1
  'text', //          2
  '## Setup', //      3
  'a', //             4
  '## Gamma rays', // 5
  'c', //             6
  ...Array.from({ length: 20 }, (_, i) => `body ${i}`), // 7–26
  '# Usage', //       27
  'u', //             28
].join('\n');
/** DOC 的标题级别(Milkdown 视图句柄与之一致才按序号定位)。 */
const DOC_LEVELS = [1, 2, 2, 1];
const views: EditorView[] = [];

function mountEditor(path = MD, doc = DOC, line = 4): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const base = EditorState.create({ doc });
  const v = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(base.doc.line(line).from),
      extensions: navigationHistoryExtension(path, 'editor'),
    }),
    parent,
  });
  useEditorStore.getState().openTab(createTab(path, doc));
  useEditorStore.getState().registerView(path, v, 'editor');
  views.push(v);
  return v;
}

const cursorLine = (v: EditorView): number => v.state.doc.lineAt(v.state.selection.main.head).number;
const items = () => screen.queryAllByRole('treeitem');
const labels = () => items().map((i) => i.getAttribute('aria-label'));
const selectedLabel = () => items().find((i) => i.getAttribute('aria-selected') === 'true')?.getAttribute('aria-label');
const currentLabel = () => items().find((i) => i.hasAttribute('data-current'))?.getAttribute('aria-label');
const item = (label: string) => items().find((i) => i.getAttribute('aria-label') === label)!;
// 空状态只静态显示(VSCode outlinePane _showMessage 同样不作 live region):不带 role / aria-live
const emptyText = (): string | null => {
  const el = document.querySelector('[data-outline-empty]');
  if (el === null) return null;
  expect(el.matches('[role], [aria-live]')).toBe(false);
  return el.textContent;
};
const frame = () => act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));

function moveCursor(v: EditorView, line: number): Promise<void> {
  v.dispatch({ selection: EditorSelection.cursor(v.state.doc.line(line).from) });
  document.dispatchEvent(new Event('selectionchange'));
  return frame();
}

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
    mode: 'source',
  });
  __resetOutlineStoreForTest();
  useOutlineStore.setState({ expanded: true });
  resetNavigationHistory();
});

afterEach(() => {
  cleanup();
  virt.window = null;
  for (const v of views.splice(0)) {
    v.dom.remove();
    v.destroy();
  }
  __resetMarkdownOutlineForTest();
});

describe('分区与空状态', () => {
  it('标题栏切换展开(aria-expanded);默认折叠时不渲染内容', () => {
    useOutlineStore.setState({ expanded: false });
    render(<OutlineSection />);
    const header = screen.getByRole('button', { name: '大纲' });
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(emptyText()).toBeNull();
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(useOutlineStore.getState().expanded).toBe(true);
    expect(emptyText()).toBe('活动编辑器无法提供大纲信息。');
  });

  it('非 Markdown → 无法提供大纲信息;没有标题 → 在文档「x」中找不到符号(静态说明,不播报)', async () => {
    resetAnnouncer();
    mountEditor('/w/a.ts', 'const a = 1;\n', 1);
    render(<OutlineSection />);
    expect(emptyText()).toBe('活动编辑器无法提供大纲信息。');
    cleanup();
    mountEditor('/w/plain.md', 'just text\n', 1);
    render(<OutlineSection />);
    await waitFor(() => expect(emptyText()).toBe('在文档「plain.md」中找不到符号'));
    expect([...announcedTexts('polite'), ...announcedTexts('assertive')]).toEqual([]);
  });
});

describe('树', () => {
  it('读屏语义:tree「大纲」、treeitem 的 aria-level / aria-expanded / posinset / setsize / 名称;显示 `##` 名称', async () => {
    mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    expect(screen.getByRole('tree').getAttribute('aria-label')).toBe('大纲');
    expect(labels()).toEqual(['Intro', 'Setup', 'Gamma rays', 'Usage']);
    expect(items().map((i) => i.getAttribute('aria-level'))).toEqual(['1', '2', '2', '1']);
    expect(items().map((i) => i.getAttribute('aria-expanded'))).toEqual(['true', null, null, null]);
    expect(items().map((i) => `${i.getAttribute('aria-posinset')}/${i.getAttribute('aria-setsize')}`)).toEqual(['1/2', '1/2', '2/2', '2/2']);
    expect(item('Gamma rays').textContent).toBe('## Gamma rays');
  });

  it('跟随光标:当前节加粗且为活动行;光标移动后跟随;关掉「跟随光标」后活动行不动、当前节仍标出', async () => {
    const v = mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('Setup'));
    expect(currentLabel()).toBe('Setup');
    await moveCursor(v, 28);
    await waitFor(() => expect(selectedLabel()).toBe('Usage'));
    // 「⋯」菜单:跟随光标是 menuitemcheckbox
    fireEvent.click(screen.getByRole('button', { name: '更多操作…' }));
    const follow = screen.getByRole('menuitemcheckbox', { name: '跟随光标' });
    expect(follow.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(follow);
    expect(useOutlineStore.getState().followCursor).toBe(false);
    await moveCursor(v, 6);
    await waitFor(() => expect(currentLabel()).toBe('Gamma rays'));
    expect(selectedLabel()).toBe('Usage');
  });

  // 第 160 轮 B3:VSCode revealActiveElement → tree.reveal(item, 0.5) → expandTo 展开祖先并选中;不在可见区时滚到中央
  it('折叠的节:光标进入其中的节 → 展开上级、选中该节、滚到中央;手动折叠后光标不动就不展开回来', async () => {
    const v = mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('Setup'));
    fireEvent.click(item('Intro').querySelector('span')!); // 箭头
    expect(labels()).toEqual(['Intro', 'Usage']); // 折叠当前节的上级:不立刻展开回来
    virt.scrollToIndex.mockClear();
    await moveCursor(v, 6);
    await waitFor(() => expect(selectedLabel()).toBe('Gamma rays'));
    expect(labels()).toHaveLength(4);
    expect(useOutlineStore.getState().collapsed.size).toBe(0);
    expect(virt.scrollToIndex).toHaveBeenCalledWith(2, { align: 'center' }); // jsdom 无布局 → 视为不在可见区
  });

  // 第 161 轮 A1 #3:VSCode onDidChangeCursorPosition → 150ms 后 revealActiveElement,同节内移动光标同样跟随
  it('同节内移动光标:150ms 后同样跟随(展开折叠的上级、选中当前节)', async () => {
    const v = mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('Setup'));
    fireEvent.click(item('Intro').querySelector('span')!); // 箭头:折叠当前节的上级
    expect(labels()).toEqual(['Intro', 'Usage']);
    await moveCursor(v, 3); // 仍在 Setup 节内
    expect(labels()).toEqual(['Intro', 'Usage']); // 防抖期间不动
    await waitFor(() => expect(labels()).toHaveLength(4));
    expect(selectedLabel()).toBe('Setup');
  });

  it('单击 → 编辑器定位到该标题、焦点留在大纲;记导航', async () => {
    const v = mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    fireEvent.click(item('Usage'), { detail: 1 });
    await waitFor(() => expect(cursorLine(v)).toBe(27));
    expect(v.state.selection.main.empty).toBe(true);
    expect(v.hasFocus).toBe(false);
    expect(navigationStack().entries.map((e) => e.selection?.line)).toEqual([4, 27]);
  });

  // VSCode documentSymbolsOutline.reveal(select = 双击):选中 symbol.range(Markdown = 整节)并把焦点交给编辑器
  it('双击 → 选中整节、聚焦编辑器', async () => {
    const v = mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    fireEvent.click(item('Setup'), { detail: 2 });
    await waitFor(() => expect(v.state.selection.main.from).toBe(v.state.doc.line(3).from));
    expect(v.state.selection.main.to).toBe(v.state.doc.line(4).to); // 节 = 第 3–4 行
    expect(v.hasFocus).toBe(true);
  });

  it('键盘:↓ 移动活动行(aria-activedescendant);← 折叠 / → 展开;Enter 定位并聚焦编辑器;空格定位不移焦点', async () => {
    const v = mountEditor(MD, DOC, 1);
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('Intro'));
    const tree = screen.getByRole('tree');
    tree.focus();
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    expect(selectedLabel()).toBe('Setup');
    expect(tree.getAttribute('aria-activedescendant')).toBe(item('Setup').id);
    fireEvent.keyDown(tree, { key: ' ' });
    await waitFor(() => expect(cursorLine(v)).toBe(3));
    expect(v.hasFocus).toBe(false);
    await waitFor(() => expect(currentLabel()).toBe('Setup')); // 跟随光标随定位落到该节
    fireEvent.keyDown(tree, { key: 'ArrowLeft' }); // 叶子 → 上级
    expect(selectedLabel()).toBe('Intro');
    fireEvent.keyDown(tree, { key: 'ArrowLeft' }); // 折叠
    expect(labels()).toEqual(['Intro', 'Usage']);
    fireEvent.keyDown(tree, { key: 'ArrowRight' }); // 展开
    expect(labels()).toHaveLength(4);
    fireEvent.keyDown(tree, { key: 'End' });
    fireEvent.keyDown(tree, { key: 'Enter' });
    await waitFor(() => expect(cursorLine(v)).toBe(27));
    expect(v.hasFocus).toBe(true);
  });

  it('空格在有子项的行上切换展开 / 折叠:不定位编辑器、焦点留在树(VSCode list.toggleExpand)', async () => {
    const v = mountEditor(MD, DOC, 28);
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('Usage'));
    const tree = screen.getByRole('tree');
    tree.focus();
    fireEvent.keyDown(tree, { key: 'Home' });
    expect(selectedLabel()).toBe('Intro');
    fireEvent.keyDown(tree, { key: ' ' });
    expect(item('Intro').getAttribute('aria-expanded')).toBe('false');
    expect(labels()).toEqual(['Intro', 'Usage']);
    await new Promise((r) => setTimeout(r, 20));
    expect(cursorLine(v)).toBe(28);
    expect(document.activeElement).toBe(tree);
    fireEvent.keyDown(tree, { key: ' ' });
    expect(item('Intro').getAttribute('aria-expanded')).toBe('true');
    expect(labels()).toHaveLength(4);
    await new Promise((r) => setTimeout(r, 20));
    expect(cursorLine(v)).toBe(28);
    expect(document.activeElement).toBe(tree);
  });

  it('活动行被滚轮滚出可视窗口:仍渲染,aria-activedescendant 仍指向它(同资源管理器焦点行常驻)', async () => {
    virt.window = { start: 3, end: 4 }; // 只有 Usage 在可视窗口
    mountEditor(MD, DOC, 1);
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('Intro'));
    expect(labels()).toEqual(['Intro', 'Usage']);
    expect(screen.getByRole('tree').getAttribute('aria-activedescendant')).toBe(item('Intro').id);
  });

  it('过滤:只留命中项及其上级;无匹配 → 没有匹配的符号(经常驻播报区 assertive 播一次);过滤框 Esc 清空', async () => {
    resetAnnouncer();
    mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    const box = screen.getByRole('textbox', { name: '筛选' });
    fireEvent.change(box, { target: { value: 'gam' } });
    expect(labels()).toEqual(['Intro', 'Gamma rays']);
    expect(within(item('Gamma rays')).getByText('Gam').tagName).toBe('MARK');
    expect(announcedTexts('assertive')).toEqual([]);
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(emptyText()).toBe('没有匹配的符号');
    // 无匹配:过滤框 aria-invalid(design Input 错误描边),同资源管理器树内查找(VSCode 同一树查找控件无结果带描边)
    expect(box.getAttribute('aria-invalid')).toBe('true');
    // VSCode 树内查找无结果 InputBox.showMessage → aria.alert;同一消息继续输入不重播
    expect(announcedTexts('assertive')).toEqual(['没有匹配的符号']);
    fireEvent.change(box, { target: { value: 'zzzz' } });
    expect(announcedTexts('assertive')).toEqual(['没有匹配的符号']);
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(labels()).toHaveLength(4);
    expect(box.hasAttribute('aria-invalid')).toBe(false);
    fireEvent.change(box, { target: { value: 'qqq' } });
    expect(announcedTexts('assertive')).toEqual(['没有匹配的符号', '没有匹配的符号']);
  });

  // 第 160 轮 B2:VSCode outlinePane 过滤开始时 getViewState() + expandAll(),过滤期间折叠当场生效,清空时 setInput(viewState) 恢复
  it('过滤:开始时全部展开;过滤期间 ← / 箭头 / 全部折叠当场可见;清空过滤回到过滤前的折叠与活动行', async () => {
    useOutlineStore.setState({ followCursor: false });
    mountEditor(MD, DOC, 1);
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    fireEvent.click(item('Usage'), { detail: 1 }); // 过滤前的活动行
    fireEvent.click(item('Intro').querySelector('span')!); // 过滤前:折叠 Intro
    expect(labels()).toEqual(['Intro', 'Usage']);
    const box = screen.getByRole('textbox', { name: '筛选' });
    fireEvent.change(box, { target: { value: 's' } }); // Setup / Gamma rays / Usage 命中,Intro 作为上级保留
    expect(labels()).toEqual(['Intro', 'Setup', 'Gamma rays', 'Usage']); // 全部展开

    const tree = screen.getByRole('tree');
    fireEvent.click(item('Intro'), { detail: 1 });
    fireEvent.keyDown(tree, { key: 'ArrowLeft' }); // ← 折叠
    expect(labels()).toEqual(['Intro', 'Usage']);
    expect(item('Intro').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(item('Intro').querySelector('span')!); // 箭头展开
    expect(labels()).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: '全部折叠' }));
    expect(labels()).toEqual(['Intro', 'Usage']);
    fireEvent.click(item('Intro').querySelector('span')!);
    expect(labels()).toHaveLength(4);

    fireEvent.keyDown(box, { key: 'Escape' }); // 清空
    expect(labels()).toEqual(['Intro', 'Usage']); // 过滤前的折叠(过滤期间展开 Intro 不影响)
    expect(selectedLabel()).toBe('Usage');
  });

  it('排序依据(menuitemradio):按名称 → 同级按标题文字排', async () => {
    mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    fireEvent.click(screen.getByRole('button', { name: '更多操作…' }));
    expect(screen.getByRole('menuitemradio', { name: '排序依据：位置' }).getAttribute('aria-checked')).toBe('true');
    // 方向键在可勾选项间漫游(use-menu-keyboard 认 menuitemcheckbox / menuitemradio)
    await frame();
    expect(document.activeElement?.getAttribute('role')).toBe('menuitemcheckbox');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toContain('排序依据：位置');
    fireEvent.click(screen.getByRole('menuitemradio', { name: '排序依据：名称' }));
    expect(labels()).toEqual(['Intro', 'Gamma rays', 'Setup', 'Usage']);
  });

  it('全部折叠', async () => {
    mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(selectedLabel()).toBe('Setup')); // 先等跟随光标的首次定位
    fireEvent.click(screen.getByRole('button', { name: '全部折叠' }));
    expect(labels()).toEqual(['Intro', 'Usage']);
  });

  // 第 301 轮 B 组:VSCode paneview.css `.pane:hover` / `.pane:focus-within`:悬停整个大纲分区(含树)或焦点在分区内时显示
  // 标题栏操作。jsdom 不算 :hover,按 Tailwind group 结构断言作用域。
  it('标题栏「全部折叠」在悬停 / 焦点落在整个大纲分区(含树)时显示', async () => {
    mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    const bar = screen.getByRole('button', { name: '全部折叠' }).parentElement!;
    const tokens = bar.className.split(/\s+/);
    expect(tokens).toContain('opacity-0');
    expect(tokens).toContain('group-hover:opacity-100');
    expect(tokens).toContain('group-focus-within:opacity-100');
    expect(tokens).not.toContain('focus-within:opacity-100');
    expect(bar.closest('.group')).toBe(screen.getByTestId('outline-view'));
    expect(screen.getByTestId('outline-view').contains(screen.getByRole('tree'))).toBe(true);
  });

  it('「聚焦到大纲视图」→ 焦点进树', async () => {
    mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    act(() => focusOutlineView());
    expect(document.activeElement).toBe(screen.getByRole('tree'));
  });

  // 大纲收起(默认)时执行:展开后挂载的正文兑现这次请求(VSCode openView(id, focus=true));解析中先等结果
  it('「聚焦到大纲视图」在大纲收起时 → 展开并焦点进树;之后手动收起 / 展开不再抢焦点', async () => {
    useOutlineStore.setState({ expanded: false });
    const v = mountEditor();
    render(<OutlineSection />);
    v.focus();
    act(() => focusOutlineView());
    // 解析结果在 act 之外到达:行先提交进 DOM,聚焦在随后的 passive effect 里做 → 焦点与行一起等(只等行,waitFor 收尾的
    // setTimeout(0) 可能先于该 effect,CI 上偶发「焦点仍在编辑器」)
    await waitFor(() => {
      expect(items()).toHaveLength(4);
      expect(document.activeElement).toBe(screen.getByRole('tree'));
    });
    v.focus();
    const header = screen.getByRole('button', { name: '大纲' });
    fireEvent.click(header);
    fireEvent.click(header);
    await waitFor(() => expect(items()).toHaveLength(4));
    expect(v.hasFocus).toBe(true);
  });

  it('编辑后防抖重解析;换 tab 跟随活动编辑器', async () => {
    mountEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    act(() => useEditorStore.getState().updateContent(MD, `${DOC}\n## Added`));
    expect(items()).toHaveLength(4); // 防抖期间沿用上次结果
    await waitFor(() => expect(labels()).toContain('Added'));
    mountEditor('/w/other.md', '# Other\n', 1);
    await waitFor(() => expect(labels()).toEqual(['Other']));
  });

  // 语法树约为文档的 20–90 倍:大纲只为活动文档保留一份,离开即放下(文本各不相同,避开结果缓存、确实走解析)
  it('换文档 / 换到非 Markdown / 关 tab / 收起大纲 / 卸载后,不再保留上一篇的语法树', async () => {
    const { unmount } = render(<OutlineSection />);
    mountEditor('/w/mem-a.md', '# Mem A\n', 1);
    await waitFor(() => expect(retainedMarkdownParseKey()).toBe('/w/mem-a.md'));
    mountEditor('/w/mem-b.md', '# Mem B\n', 1);
    await waitFor(() => expect(retainedMarkdownParseKey()).toBe('/w/mem-b.md'));
    mountEditor('/w/x.ts', 'const x = 1;\n', 1);
    await waitFor(() => expect(retainedMarkdownParseKey()).toBeUndefined());
    // tab 还开着的文档:结果缓存留着(切回不重解析)
    expect(cachedMarkdownOutline('# Mem A\n')).toBeDefined();

    mountEditor('/w/mem-c.md', '# Mem C\n', 1);
    await waitFor(() => expect(retainedMarkdownParseKey()).toBe('/w/mem-c.md'));
    act(() => {
      const s = useEditorStore.getState();
      for (const t of [...s.tabs]) s.closeTab(t.id);
    });
    await waitFor(() => expect(retainedMarkdownParseKey()).toBeUndefined());
    // 关掉的文档:缓存的整篇文本与符号也丢掉
    expect(cachedMarkdownOutline('# Mem C\n')).toBeUndefined();

    mountEditor('/w/mem-d.md', '# Mem D\n', 1);
    await waitFor(() => expect(retainedMarkdownParseKey()).toBe('/w/mem-d.md'));
    act(() => useOutlineStore.setState({ expanded: false }));
    await waitFor(() => expect(retainedMarkdownParseKey()).toBeUndefined());
    expect(cachedMarkdownOutline('# Mem D\n')).toBeDefined();

    act(() => useOutlineStore.setState({ expanded: true }));
    act(() => useEditorStore.getState().updateContent('/w/mem-d.md', '# Mem D2\n'));
    await waitFor(() => expect(retainedMarkdownParseKey()).toBe('/w/mem-d.md'));
    unmount();
    await waitFor(() => expect(retainedMarkdownParseKey()).toBeUndefined());
  });

  it('大纲显示 B 时在后台关掉 A(或大纲收起时关掉),A 缓存的整篇文本与符号一起丢掉;B 的留着', async () => {
    render(<OutlineSection />);
    mountEditor('/w/bg-a.md', '# Bg A\n', 1);
    await waitFor(() => expect(labels()).toEqual(['Bg A']));
    mountEditor('/w/bg-b.md', '# Bg B\n', 1);
    await waitFor(() => expect(labels()).toEqual(['Bg B']));
    expect(cachedMarkdownOutline('# Bg A\n')).toBeDefined();
    act(() => useEditorStore.getState().closeTab('/w/bg-a.md'));
    expect(cachedMarkdownOutline('# Bg A\n')).toBeUndefined();
    expect(cachedMarkdownOutline('# Bg B\n')).toBeDefined();

    act(() => useOutlineStore.setState({ expanded: false }));
    act(() => useEditorStore.getState().closeTab('/w/bg-b.md'));
    expect(cachedMarkdownOutline('# Bg B\n')).toBeUndefined();
  });
});

// VSCode outlinePane:换编辑器时按 `${outlineKind}/${uri}` 存旧文档的树状态(折叠 / 焦点)进 LRU(10)、换回时取回;每个编辑器新建一棵树,
// 过滤框不带过去。
describe('树状态按文档分别记', () => {
  const B = '/w/b.md';

  it('A 里折叠的节、过滤词、活动行不带到 B(同名标题也不受影响);换回 A 时折叠 / 活动行恢复、过滤词已清空', async () => {
    useOutlineStore.setState({ followCursor: false }); // 活动行只由用户操作决定
    mountEditor(MD, DOC, 1);
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    fireEvent.click(item('Intro').querySelector('span')!); // A:折叠 Intro
    expect(labels()).toEqual(['Intro', 'Usage']);
    fireEvent.click(item('Intro'), { detail: 1 }); // A 的活动行 = Intro
    fireEvent.change(screen.getByRole('textbox', { name: '筛选' }), { target: { value: 'us' } });
    expect(labels()).toEqual(['Usage']);

    mountEditor(B, DOC, 1); // 同样的标题结构
    await waitFor(() => expect(labels()).toEqual(['Intro', 'Setup', 'Gamma rays', 'Usage']));
    expect((screen.getByRole('textbox', { name: '筛选' }) as HTMLInputElement).value).toBe('');
    expect(selectedLabel()).toBeUndefined();
    fireEvent.click(item('Gamma rays'), { detail: 1 }); // B 的活动行
    expect(selectedLabel()).toBe('Gamma rays');

    act(() => useEditorStore.getState().switchTab(MD));
    await waitFor(() => expect(labels()).toEqual(['Intro', 'Usage']));
    expect(selectedLabel()).toBe('Intro');
    expect((screen.getByRole('textbox', { name: '筛选' }) as HTMLInputElement).value).toBe('');

    act(() => useEditorStore.getState().switchTab(B));
    await waitFor(() => expect(labels()).toHaveLength(4));
    expect(selectedLabel()).toBe('Gamma rays');
  });

  it('最多记最近 10 个文档(LRU):更早的回到默认(全部展开)', async () => {
    mountEditor(MD, DOC, 1);
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    fireEvent.click(item('Intro').querySelector('span')!);
    expect(labels()).toEqual(['Intro', 'Usage']);
    for (let i = 0; i < OUTLINE_VIEW_STATES_MAX; i++) {
      mountEditor(`/w/n${i}.md`, `# N${i}\n`, 1);
      await waitFor(() => expect(labels()).toEqual([`N${i}`]));
    }
    act(() => useEditorStore.getState().switchTab(MD));
    await waitFor(() => expect(labels()).toHaveLength(4));
  });
});

// 第 197 轮 B1:指针按下引起的获焦不设默认活动行、不滚到第一行(同搜索结果树;VSCode 指针获焦后由点到的行设焦点)
describe('指针获焦不跳回顶部', () => {
  it('无活动行时按下鼠标获焦:不设第一行、不滚动;单击的行成为活动行并定位;键盘获焦仍设第一行', async () => {
    useOutlineStore.setState({ followCursor: false });
    const v = mountEditor(MD, DOC, 1);
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    expect(selectedLabel()).toBeUndefined();
    virt.scrollToIndex.mockClear();
    const tree = screen.getByRole('tree');
    fireEvent.mouseDown(item('Usage'));
    act(() => tree.focus());
    expect(selectedLabel()).toBeUndefined();
    expect(virt.scrollToIndex).not.toHaveBeenCalled();
    fireEvent.click(item('Usage'), { detail: 1 });
    expect(selectedLabel()).toBe('Usage');
    await waitFor(() => expect(cursorLine(v)).toBe(27));

    act(() => {
      tree.blur();
      useOutlineStore.getState().setActiveId(null);
    });
    await new Promise((r) => setTimeout(r, 0)); // 指针按下标记在本任务结束后复位
    act(() => tree.focus());
    expect(selectedLabel()).toBe('Intro');
  });

  it('指针获焦后没有活动行:Enter / 空格 / ← / → 消费但不作用于任何行;↓ 落到第一行', async () => {
    useOutlineStore.setState({ followCursor: false });
    const v = mountEditor(MD, DOC, 1);
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    const tree = screen.getByRole('tree');
    fireEvent.mouseDown(item('Usage'));
    act(() => tree.focus());
    for (const key of ['Enter', ' ', 'ArrowLeft', 'ArrowRight']) {
      expect(fireEvent.keyDown(tree, { key }), key).toBe(false); // preventDefault
    }
    expect(labels()).toHaveLength(4); // 没有折叠 Intro
    expect(selectedLabel()).toBeUndefined();
    await frame();
    expect(cursorLine(v)).toBe(1); // 没有定位到第一节
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    expect(selectedLabel()).toBe('Intro');
  });
});

// 第 268 轮:编辑器组被同 dock 组的面板挡住。设置 / 欢迎 / 差异 tab = 编辑器(VSCode 活动编辑器是它们)→ 空状态;
// 终端 / 输出 = 视图 → 照常列出,单击先露出编辑器组再定位(dockview 把看不见的面板 DOM 摘下)
describe('编辑器组被同 dock 组的面板挡住', () => {
  // 面板类型是否「编辑器区」按注册表判(isEditorAreaPanelType)
  beforeAll(() => bootCorePlugins());
  afterAll(() => shutdownCorePlugins());
  let mru: { dispose(): void } | null = null;
  afterEach(() => {
    mru?.dispose();
    setDockApi(null);
    vi.unstubAllGlobals();
  });

  function dockWithEditor(v?: EditorView) {
    const api = createDock().api as DockviewApi;
    setDockApi(api);
    mru = trackGroupMru(api); // 「被挡住」按同 dock 组里面板的激活先后判(isEditorGroupCoveredByEditorArea)
    const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
    if (v) {
      // 同 dockview onlyWhenVisible:不可见时内容 DOM 摘下,露出时接回
      const parent = v.dom.parentElement!;
      editor.api.onDidVisibilityChange(({ isVisible }) => {
        if (isVisible) document.body.appendChild(parent);
        else parent.remove();
      });
    }
    const cover = (component: string) =>
      act(() => {
        api.addPanel({ id: `cover-${component}`, component, title: component, position: { referencePanel: 'editor', direction: 'within' } });
      });
    return { api, editor, cover };
  }

  it.each(['settings', 'welcome', 'conflict-diff'])('%s 挡住 → 「活动编辑器无法提供大纲信息」;露出编辑器组后照常列出', async (component) => {
    mountEditor();
    const { editor, cover } = dockWithEditor();
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    cover(component);
    await waitFor(() => expect(emptyText()).toBe('活动编辑器无法提供大纲信息。'));
    expect(items()).toHaveLength(0);
    act(() => editor.api.setActive());
    await waitFor(() => expect(items()).toHaveLength(4));
  });

  // 第 269 轮:重启恢复后面板 MRU 只收入窗口活动面板(另一组的搜索);被挡住按 dock 组正显示的面板判(此前按面板创建顺序
  // 判成没挡住,列出看不见的文档)
  it('重启恢复(活动面板在另一 dock 组)、设置页挡住 → 空状态', async () => {
    mountEditor();
    const api = createDock().api as DockviewApi;
    setDockApi(api);
    api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
    api.addPanel({ id: 'cover-settings', component: 'settings', title: 'settings', position: { referencePanel: 'editor', direction: 'within' } });
    api.addPanel({ id: 'search', component: 'search', title: 'search', position: { referencePanel: 'editor', direction: 'left' } });
    mru = trackGroupMru(api);
    render(<OutlineSection />);
    await waitFor(() => expect(emptyText()).toBe('活动编辑器无法提供大纲信息。'));
    expect(items()).toHaveLength(0);
  });

  it.each(['terminal', 'output'])('%s 挡住 → 照常列出;单击先露出编辑器组再定位(焦点留在大纲)', async (component) => {
    const v = mountEditor();
    const { api, cover } = dockWithEditor(v);
    cover(component);
    expect(v.dom.isConnected).toBe(false);
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    fireEvent.click(item('Usage'), { detail: 1 });
    await waitFor(() => expect(cursorLine(v)).toBe(27));
    expect(api.getPanel('editor')!.api.isVisible).toBe(true);
    expect(v.hasFocus).toBe(false);
  });

  it('终端挡住、编辑 / 预览模式:单击先露出编辑器组再按标题序号定位', async () => {
    useEditorStore.setState({ mode: 'preview' });
    useEditorStore.getState().openTab(createTab(MD, DOC));
    const { api, cover } = dockWithEditor();
    const handle: MarkdownOutlineHandle = {
      currentHeading: vi.fn(() => 0),
      headingLevels: vi.fn(() => DOC_LEVELS),
      cursor: vi.fn(() => null),
      revealHeading: vi.fn(() => api.getPanel('editor')!.api.isVisible),
      snapshot: vi.fn(() => () => {}),
    };
    registerMarkdownOutline(MD, 'editor', handle);
    cover('terminal');
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    fireEvent.click(item('Usage'), { detail: 1 });
    await waitFor(() => expect(handle.revealHeading).toHaveBeenCalledWith(3, expect.objectContaining({ focus: false })));
    expect(handle.revealHeading).toHaveLastReturnedWith(true);
  });
});

describe('编辑 / 预览模式(Milkdown 视图句柄)', () => {
  it('当前节按视图句柄;单击按标题序号定位(不聚焦,视口外才滚到靠上);双击选中整节并聚焦', async () => {
    useEditorStore.setState({ mode: 'preview' });
    useEditorStore.getState().openTab(createTab(MD, DOC));
    const handle: MarkdownOutlineHandle = {
      currentHeading: vi.fn(() => 2),
      headingLevels: vi.fn(() => DOC_LEVELS),
      cursor: vi.fn(() => null),
      revealHeading: vi.fn(() => true),
      snapshot: vi.fn(() => () => {}),
    };
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    act(() => {
      registerMarkdownOutline(MD, 'editor', handle);
    });
    await frame();
    await waitFor(() => expect(currentLabel()).toBe('Gamma rays'));
    fireEvent.click(item('Usage'), { detail: 1 });
    await waitFor(() =>
      expect(handle.revealHeading).toHaveBeenCalledWith(3, { focus: false, select: 'start', reveal: 'nearTopIfOutside' }),
    );
    fireEvent.click(item('Setup'), { detail: 2 });
    await waitFor(() =>
      expect(handle.revealHeading).toHaveBeenLastCalledWith(1, { focus: true, select: 'section', reveal: 'nearTopIfOutside' }),
    );
  });

  // 第 312 轮 B1:此前按序号硬对应,视图多出 / 少了标题时加粗与跳转都错位到别的标题
  it('视图标题与源码标题对不上(级别序列不同)→ 不加粗当前节、单击 / Enter 不定位', async () => {
    useEditorStore.setState({ mode: 'edit' });
    useEditorStore.getState().openTab(createTab(MD, DOC));
    const handle: MarkdownOutlineHandle = {
      currentHeading: vi.fn(() => 2),
      headingLevels: vi.fn(() => [1, 2, 2, 2, 1]),
      cursor: vi.fn(() => 5),
      revealHeading: vi.fn(() => true),
      snapshot: vi.fn(() => () => {}),
    };
    render(<OutlineSection />);
    await waitFor(() => expect(items()).toHaveLength(4));
    act(() => {
      registerMarkdownOutline(MD, 'editor', handle);
    });
    await frame();
    expect(handle.headingLevels).toHaveBeenCalled();
    expect(currentLabel()).toBeUndefined();
    fireEvent.click(item('Usage'), { detail: 1 });
    fireEvent.keyDown(item('Usage'), { key: 'Enter' });
    await frame();
    expect(handle.revealHeading).not.toHaveBeenCalled();
  });
});
