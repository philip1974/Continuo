// @vitest-environment jsdom
// BDD: markdown-outline 第 3 条(测试环境界面语言为中文)—— Quick Open `@` 模式:列表 / 分组标签 / 初始选中 / 过滤 / 预览 / Enter / Esc /
// 提示;源码(CodeMirror)与编辑 / 预览(Milkdown 视图句柄)。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, StateEffect, type Extension } from '@codemirror/state';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';

vi.mock('../../plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(() => new Promise(() => {})),
}));
// jsdom 无布局:虚拟列表渲染全部行(同 quick-open-modal 规范)。
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { QuickOpenModal } from '../../plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore } from '../../plugins/quick-open/store';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { openGotoSymbol } from '../../panels/Editor/editor-commands';
import { navigationStack, resetNavigationHistory } from '../../panels/Editor/navigation-history';
import { navigationHistoryExtension } from '../../panels/Editor/codemirror-navigation-history';
import {
  __resetMarkdownOutlineForTest,
  registerMarkdownOutline,
  type MarkdownOutlineHandle,
} from '../../panels/Editor/markdown-outline-registry';
import { rangeHighlightOf } from '../../panels/Editor/codemirror-symbol-reveal';
import { setDockApi } from '../../shell/dock/dock-api-ref';
import { trackGroupMru } from '../../shell/dock/group-mru';
import { bootCorePlugins, shutdownCorePlugins } from '../../core-plugins';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

const MD = '/w/notes.md';
const DOC = [
  '# Intro', //      1
  'text', //         2
  '## Setup', //     3
  'a', //            4
  'b', //            5
  '## Gamma rays', // 6
  'c', //            7
  '# Usage', //      8
  ...Array.from({ length: 20 }, (_, i) => `body ${i}`), // 9–28
  '# Appendix', //  29
  ...Array.from({ length: 20 }, (_, i) => `more ${i}`),
].join('\n');
/** DOC 的标题级别(Milkdown 视图句柄与之一致才按序号定位)。 */
const DOC_LEVELS = [1, 2, 2, 1, 1];
const views: EditorView[] = [];

function mountEditor(path = MD, doc = DOC, cursorLine = 4, extra: Extension = []): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const state = EditorState.create({ doc });
  const v = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(state.doc.line(cursorLine).from + 1),
      extensions: [navigationHistoryExtension(path, 'editor'), extra],
    }),
    parent,
  });
  useEditorStore.getState().openTab(createTab(path, doc));
  useEditorStore.getState().registerView(path, v, 'editor');
  views.push(v);
  return v;
}

const cursorLine = (v: EditorView): number => v.state.doc.lineAt(v.state.selection.main.head).number;
const input = (): HTMLInputElement => screen.getByRole('combobox') as HTMLInputElement;
const type = (q: string): void => {
  fireEvent.change(input(), { target: { value: q } });
};
const optionTexts = (): string[] => screen.queryAllByRole('option').map((o) => o.textContent ?? '');
const selectedOption = (): string | undefined =>
  screen.queryAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.textContent ?? undefined;
const nextFrame = () => act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
    mode: 'source',
  });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], loading: false, scanFailed: false });
  resetNavigationHistory();
});

afterEach(() => {
  cleanup();
  for (const v of views.splice(0)) {
    v.dom.remove();
    v.destroy();
  }
  __resetMarkdownOutlineForTest();
});

describe('源码模式(CodeMirror)', () => {
  it('⇧⌘O → `@`:列出标题(名称 + 上级标题),首行「符号（N）」;初始选中光标所在的节,编辑器不动', async () => {
    const v = mountEditor();
    openGotoSymbol();
    render(<QuickOpenModal />);
    expect(input().value).toBe('@');
    await waitFor(() => expect(optionTexts()).toHaveLength(5));
    expect(optionTexts()).toEqual(['# Intro符号（5）', '## Setup# Intro', '## Gamma rays# Intro', '# Usage', '# Appendix']);
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('符号');
    await waitFor(() => expect(selectedOption()).toBe('## Setup# Intro'));
    expect(cursorLine(v)).toBe(4);
  });

  it('`@:` 按类别:首行「字符串（N）」', async () => {
    mountEditor();
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@:');
    await waitFor(() => expect(optionTexts()[0]).toBe('# Intro字符串（5）'));
  });

  // VSCode gotoSymbolQuickAccess onDidChangeActive:revealRangeInCenter + rangeHighlight(整节),不移光标;关闭时 clearDecorations
  it('过滤 → 首个命中预览(整节高亮、光标不动、焦点留在输入框);↓ 跟随;Esc → 高亮清掉、光标仍在原处', async () => {
    const v = mountEditor();
    const section = (from: number, to: number) => ({ from: v.state.doc.line(from).from, to: v.state.doc.line(to).to });
    openGotoSymbol();
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()).toHaveLength(5));
    input().focus();
    type('@s');
    await waitFor(() => expect(optionTexts().map((t) => t.split('#').filter(Boolean)[0]?.trim())).toEqual(['Setup', 'Gamma rays', 'Usage']));
    await waitFor(() => expect(rangeHighlightOf(v)).toEqual(section(3, 5)));
    expect(cursorLine(v)).toBe(4);
    expect(document.activeElement).toBe(input());
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    await waitFor(() => expect(rangeHighlightOf(v)).toEqual(section(6, 7)));
    expect(v.dom.querySelectorAll('.cm-rangeHighlight').length).toBeGreaterThan(0);
    expect(cursorLine(v)).toBe(4);
    act(() => useQuickOpenStore.getState().close());
    expect(rangeHighlightOf(v)).toBeNull();
    expect(cursorLine(v)).toBe(4);
    expect(navigationStack().entries).toHaveLength(0); // 预览与恢复不记导航
  });

  // 第 160 轮 B1:此前预览把光标移进折叠区 → 折叠被展开,Esc 只还原选区 / 滚动,节保持展开
  it('预览折叠里的节:折叠不被展开;Esc 后折叠原样', async () => {
    const v = mountEditor(MD, DOC, 1, codeFolding());
    act(() => v.dispatch({ effects: foldEffect.of({ from: v.state.doc.line(2).to, to: v.state.doc.line(7).to }) }));
    expect(foldedRanges(v.state).size).toBe(1);
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@gam');
    await waitFor(() => expect(rangeHighlightOf(v)).not.toBeNull());
    expect(foldedRanges(v.state).size).toBe(1);
    expect(cursorLine(v)).toBe(1);
    act(() => useQuickOpenStore.getState().close());
    expect(foldedRanges(v.state).size).toBe(1);
    expect(cursorLine(v)).toBe(1);
  });

  it('预览中模块还没落地就关闭 → 不留下高亮', async () => {
    const v = mountEditor();
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@gam');
    act(() => useQuickOpenStore.getState().close());
    await nextFrame();
    await nextFrame();
    expect(rangeHighlightOf(v)).toBeNull();
  });

  it('Enter → 关闭、光标到标题并聚焦编辑器;记导航「原位置 → 标题」', async () => {
    const v = mountEditor();
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@appendix');
    await waitFor(() => expect(optionTexts()).toHaveLength(1));
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
    await nextFrame();
    await waitFor(() => expect(cursorLine(v)).toBe(29));
    expect(v.hasFocus).toBe(true);
    expect(navigationStack().entries.map((e) => e.selection?.line)).toEqual([4, 29]);
  });

  it('删掉 `@` 回到文件搜索 → 高亮清掉、光标仍在原处', async () => {
    const v = mountEditor();
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@gam');
    await waitFor(() => expect(rangeHighlightOf(v)).not.toBeNull());
    type('gam');
    expect(rangeHighlightOf(v)).toBeNull();
    expect(cursorLine(v)).toBe(4);
  });

  // 第 182 轮 A1:`:` 进入时重新取「打开前」滚动位置,那时 `@` 的恢复滚动还没落地 → 记成了 `@` 预览的位置
  it('`@` 预览后改成 `:` 再 Esc → 回到打开 Quick Open 前的滚动位置(不是 `@` 预览滚到的位置)', async () => {
    // jsdom 无布局:用带标记的 effect 代替真实滚动快照,记录视图「当前滚动位置」;同 CodeMirror,滚动在下一次测量(下一帧)才落地
    const scrollTo = StateEffect.define<string>();
    let scroll = 'before-open';
    const track = EditorView.updateListener.of((u) => {
      for (const tr of u.transactions) {
        for (const e of tr.effects) if (e.is(scrollTo)) requestAnimationFrame(() => (scroll = e.value));
      }
    });
    const v = mountEditor(MD, DOC, 4, track);
    v.scrollSnapshot = () => scrollTo.of(scroll) as unknown as ReturnType<EditorView['scrollSnapshot']>;
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@gam');
    await waitFor(() => expect(rangeHighlightOf(v)).not.toBeNull());
    scroll = 'symbol-preview'; // 预览把视图滚到了「Gamma rays」
    type(':');
    await nextFrame();
    expect(scroll).toBe('before-open');
    act(() => useQuickOpenStore.getState().close());
    await nextFrame();
    expect(scroll).toBe('before-open');
    expect(rangeHighlightOf(v)).toBeNull();
    expect(cursorLine(v)).toBe(4);
  });

  // 第 181 轮 B2:VSCode gotoSymbolQuickAccess doGetSymbolPicks —— 多段查询整串匹配不上时,第一段匹配符号、其余段匹配容器名
  //(容器分数加到符号分数上);整串能匹配符号时照整串(不再要求容器)。
  it('「符号名 + 空格 + 上级名」:`@install linux` 只命中 Linux 下的 Install(名称与上级名命中字符高亮)', async () => {
    mountEditor('/w/setup.md', ['# Linux', '## Install', 'x', '# Windows', '## Install', 'y', '## Change log'].join('\n'), 1);
    openGotoSymbol();
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()).toHaveLength(5));
    type('@install linux');
    await waitFor(() => expect(optionTexts()).toEqual(['## Install# Linux符号（1）']));
    const marks = Array.from(screen.getByRole('option').querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toEqual(['Install', 'Linux']);
    type('@install windows');
    await waitFor(() => expect(optionTexts()).toEqual(['## Install# Windows符号（1）']));
    // 整串可匹配符号名 → 不看上级名(上级 Windows 不含 log 也命中)
    type('@change log');
    await waitFor(() => expect(optionTexts()).toEqual(['## Change log# Windows符号（1）']));
    type('@install mac');
    await waitFor(() => expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('没有匹配的编辑器符号'));
  });

  // VSCode gotoSymbolQuickAccess 按 symbol.name(`## 标题`)匹配:`@##` 按级别筛、`@## inst` 命中;此前只匹配标题文字,都无结果
  it('按符号名匹配:`@##` 筛出二级标题,`@## inst` 命中 `## Install`(高亮落在名称上)', async () => {
    mountEditor('/w/setup.md', ['# Intro', '## Install', '### Linux'].join('\n'), 1);
    openGotoSymbol();
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()).toHaveLength(3));
    type('@##');
    await waitFor(() => expect(optionTexts().map((t) => t.split('#').filter(Boolean)[0]?.trim())).toEqual(['Install', 'Linux']));
    type('@## inst');
    await waitFor(() => expect(optionTexts()[0]).toContain('## Install'));
    const marks = Array.from(screen.getAllByRole('option')[0]!.querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks.join('')).toBe('## Inst');
  });

  it('⌘P 里键入 `@` 同样进入该模式', async () => {
    mountEditor();
    act(() => useQuickOpenStore.getState().open());
    render(<QuickOpenModal />);
    type('@');
    await waitFor(() => expect(optionTexts()).toHaveLength(5));
  });
});

describe('提示(VSCode 同款)', () => {
  it('没有编辑器 → 先打开文本编辑器;Enter 无动作', () => {
    openGotoSymbol();
    render(<QuickOpenModal />);
    expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('若要转到符号，请先打开包含符号信息的文本编辑器。');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(useQuickOpenStore.getState().isOpen).toBe(true);
  });

  it('非 Markdown(无语言服务)→ 不提供符号信息', () => {
    mountEditor('/w/a.ts', 'const a = 1;\n# not md\n', 1);
    openGotoSymbol();
    render(<QuickOpenModal />);
    expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('活动文本编辑器不提供符号信息。');
  });

  it('没有标题 → 没有编辑器符号;无匹配 → 没有匹配的编辑器符号', async () => {
    mountEditor('/w/plain.md', 'just text\n', 1);
    openGotoSymbol();
    render(<QuickOpenModal />);
    await waitFor(() => expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('没有编辑器符号'));
    cleanup();
    mountEditor();
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@zzz');
    await waitFor(() => expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('没有匹配的编辑器符号'));
  });
});

describe('编辑 / 预览模式(Milkdown 视图句柄)', () => {
  function fakeHandle(current: number, levels: readonly number[] = DOC_LEVELS) {
    const restore = vi.fn();
    const handle: MarkdownOutlineHandle = {
      currentHeading: vi.fn(() => current),
      headingLevels: vi.fn(() => levels),
      cursor: vi.fn(() => null),
      revealHeading: vi.fn(() => true),
      snapshot: vi.fn(() => restore),
    };
    return { handle, restore };
  }

  // 第 312 轮 B1:视图里的标题与源码标题对不上(如表格后接 `---` 时两边解析分歧)→ 不按序号跳(宁可不跳也不跳错)
  it('视图标题与源码标题对不上(级别序列不同)→ 不标当前节、Enter 不定位', async () => {
    useEditorStore.setState({ mode: 'edit' });
    useEditorStore.getState().openTab(createTab(MD, DOC));
    const { handle } = fakeHandle(2, [1, 2, 2, 2, 1, 1]);
    registerMarkdownOutline(MD, 'editor', handle);
    openGotoSymbol();
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()).toHaveLength(5));
    expect(selectedOption()).toBe('# Intro符号（5）'); // 首行(带分组标签),不是当前节 Gamma rays
    type('@setup');
    await waitFor(() => expect(optionTexts()).toHaveLength(1));
    fireEvent.keyDown(input(), { key: 'Enter' });
    await nextFrame();
    expect(handle.revealHeading).not.toHaveBeenCalled();
  });

  for (const mode of ['edit', 'preview'] as const) {
    it(`${mode}:初始选中当前节;移动 → 按标题序号预览(不聚焦、不移光标、居中);Esc → 恢复快照`, async () => {
      useEditorStore.setState({ mode });
      useEditorStore.getState().openTab(createTab(MD, DOC));
      const { handle, restore } = fakeHandle(2);
      registerMarkdownOutline(MD, 'editor', handle);
      openGotoSymbol();
      render(<QuickOpenModal />);
      await waitFor(() => expect(selectedOption()).toBe('## Gamma rays# Intro'));
      expect(handle.revealHeading).not.toHaveBeenCalled();
      fireEvent.keyDown(input(), { key: 'ArrowDown' });
      await waitFor(() =>
        expect(handle.revealHeading).toHaveBeenLastCalledWith(3, { focus: false, select: 'none', reveal: 'center' }),
      );
      act(() => useQuickOpenStore.getState().close());
      expect(restore).toHaveBeenCalledTimes(1);
    });
  }

  // 第 160 轮 B4:`@` 确认 = VSCode gotoLocation(revealRangeInCenter,看得见也居中)
  it('Enter → 光标到标题开头、居中并聚焦(下一帧),不恢复快照', async () => {
    useEditorStore.setState({ mode: 'edit' });
    useEditorStore.getState().openTab(createTab(MD, DOC));
    const { handle, restore } = fakeHandle(0);
    registerMarkdownOutline(MD, 'editor', handle);
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@setup');
    await waitFor(() => expect(optionTexts()).toHaveLength(1));
    fireEvent.keyDown(input(), { key: 'Enter' });
    await nextFrame();
    expect(handle.revealHeading).toHaveBeenLastCalledWith(1, { focus: true, select: 'start', reveal: 'center' });
    expect(restore).not.toHaveBeenCalled();
  });
});

// 第 268 轮:编辑器组被同 dock 组的面板挡住。设置 / 欢迎 / 差异 tab = 编辑器(VSCode 活动编辑器是它们)→ 不列符号,提示先打开
// 文本编辑器;终端 / 输出 = 视图 → 照常列出,Enter 先露出编辑器组再跳转(dockview 把看不见的面板 DOM 摘下)
describe('编辑器组被同 dock 组的面板挡住', () => {
  beforeAll(() => bootCorePlugins());
  afterAll(() => shutdownCorePlugins());
  let mru: { dispose(): void } | null = null;
  afterEach(() => {
    mru?.dispose();
    setDockApi(null);
    vi.unstubAllGlobals();
  });

  /** restored:重启恢复 —— 面板 MRU 跟踪始于布局恢复之后,窗口活动面板在另一 dock 组(搜索)。 */
  function dockCoveredBy(component: string, v?: EditorView, restored = false) {
    const api = createDock().api as DockviewApi;
    setDockApi(api);
    if (!restored) mru = trackGroupMru(api); // 「被挡住」按同 dock 组里面板的激活先后判(isEditorGroupCoveredByEditorArea)
    const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
    if (v) {
      const parent = v.dom.parentElement!;
      editor.api.onDidVisibilityChange(({ isVisible }) => {
        if (isVisible) document.body.appendChild(parent);
        else parent.remove();
      });
    }
    api.addPanel({ id: `cover-${component}`, component, title: component, position: { referencePanel: 'editor', direction: 'within' } });
    if (restored) {
      api.addPanel({ id: 'search', component: 'search', title: 'search', position: { referencePanel: 'editor', direction: 'left' } });
      mru = trackGroupMru(api);
    }
    return { editorVisible: () => api.getPanel('editor')!.api.isVisible };
  }

  // 第 269 轮:重启恢复后面板 MRU 只收入窗口活动面板;被挡住按 dock 组正显示的面板判(此前按面板创建顺序判成没挡住)
  it('重启恢复(活动面板在另一 dock 组)、设置页挡住 → 不列符号', () => {
    mountEditor();
    dockCoveredBy('settings', undefined, true);
    openGotoSymbol();
    render(<QuickOpenModal />);
    expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('若要转到符号，请先打开包含符号信息的文本编辑器。');
    expect(optionTexts()).toEqual([]);
  });

  for (const mode of ['source', 'edit'] as const) {
    it.each(['settings', 'welcome', 'conflict-diff'])(`${mode}:%s 挡住 → 不列符号,提示先打开文本编辑器`, (component) => {
      useEditorStore.setState({ mode });
      if (mode === 'source') mountEditor();
      else {
        useEditorStore.getState().openTab(createTab(MD, DOC));
        registerMarkdownOutline(MD, 'editor', {
          currentHeading: () => 0,
          headingLevels: () => DOC_LEVELS,
          cursor: () => null,
          revealHeading: () => true,
          snapshot: () => () => {},
        });
      }
      dockCoveredBy(component);
      openGotoSymbol();
      render(<QuickOpenModal />);
      expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('若要转到符号，请先打开包含符号信息的文本编辑器。');
      expect(optionTexts()).toEqual([]);
    });
  }

  it.each(['terminal', 'output'])('源码模式:%s 挡住 → 照常列出;Enter 先露出编辑器组再跳转', async (component) => {
    const v = mountEditor();
    const dock = dockCoveredBy(component, v);
    expect(v.dom.isConnected).toBe(false);
    openGotoSymbol();
    render(<QuickOpenModal />);
    await waitFor(() => expect(optionTexts()).toHaveLength(5));
    type('@appendix');
    await waitFor(() => expect(optionTexts()).toHaveLength(1));
    fireEvent.keyDown(input(), { key: 'Enter' });
    await nextFrame();
    await waitFor(() => expect(cursorLine(v)).toBe(29));
    expect(dock.editorVisible()).toBe(true);
  });

  it('编辑模式:终端挡住 → 照常列出;Enter 先露出编辑器组再按标题序号跳转', async () => {
    useEditorStore.setState({ mode: 'edit' });
    useEditorStore.getState().openTab(createTab(MD, DOC));
    const dock = dockCoveredBy('terminal');
    const revealHeading = vi.fn(() => dock.editorVisible());
    registerMarkdownOutline(MD, 'editor', {
      currentHeading: () => 0,
      headingLevels: () => DOC_LEVELS,
      cursor: () => null,
      revealHeading,
      snapshot: () => () => {},
    });
    openGotoSymbol();
    render(<QuickOpenModal />);
    type('@setup');
    await waitFor(() => expect(optionTexts()).toHaveLength(1));
    fireEvent.keyDown(input(), { key: 'Enter' });
    await nextFrame();
    expect(revealHeading).toHaveBeenLastCalledWith(1, { focus: true, select: 'start', reveal: 'center' });
    expect(revealHeading).toHaveLastReturnedWith(true);
  });
});
