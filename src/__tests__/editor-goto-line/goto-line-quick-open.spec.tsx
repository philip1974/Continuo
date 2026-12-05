// @vitest-environment jsdom
// BDD: editor-goto-line 第 3 条(测试环境界面语言为中文) —— Quick Open `:` 模式:实时预览、Enter 跳转、Esc 恢复、越界夹取、无编辑器提示。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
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
import { openGotoLine } from '../../panels/Editor/editor-commands';
import { rangeHighlightOf } from '../../panels/Editor/codemirror-symbol-reveal';
import { registerTextCommandRunner } from '../../panels/Editor/editor-text-commands';
import { registerSearchEditorHandle } from '../../panels/SearchEditor/search-editor-open';
import { TEXT_EDITOR_ATTR } from '../../lib/editor-text-focus';
import {
  CONFLICT_DIFF_PANEL_TYPE,
  CONFLICT_DIFF_TITLE_KEY,
  conflictDiffPanelId,
} from '../../panels/Editor/conflict-diff-constants';
import { registerConflictDiffMineView } from '../../panels/Editor/conflict-diff-mine-view';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { trackGroupMru } from '@/shell/dock/group-mru';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

const TAB = '/w/a.ts';
const lines = (n: number): string => Array.from({ length: n }, (_, i) => `line ${i + 1} text`).join('\n');
const DOC = lines(50);
let view: EditorView | null = null;

function mountEditor(doc = DOC, extensions: Extension = []): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const v = new EditorView({ state: EditorState.create({ doc, selection: EditorSelection.cursor(3), extensions }), parent });
  useEditorStore.getState().openTab(createTab(TAB, doc));
  useEditorStore.getState().registerView(TAB, v, 'editor');
  view = v;
  return v;
}

const cursorLine = (v: EditorView): number => v.state.doc.lineAt(v.state.selection.main.head).number;
const cursorColumn = (v: EditorView): number => {
  const head = v.state.selection.main.head;
  return head - v.state.doc.lineAt(head).from + 1;
};
const lineRange = (v: EditorView, n: number) => ({ from: v.state.doc.line(n).from, to: v.state.doc.line(n).to });
const input = (): HTMLInputElement => screen.getByRole('combobox') as HTMLInputElement;
const type = (q: string): void => {
  fireEvent.change(input(), { target: { value: q } });
};

beforeEach(() => {
  // jsdom 无 Range 布局:CodeMirror 量尺寸时调用(同 editor-find-widget 规范)
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], loading: false, scanFailed: false });
});

afterEach(() => {
  cleanup();
  if (view) {
    useEditorStore.getState().unregisterView(TAB, view);
    view.dom.remove();
    view.destroy();
    view = null;
  }
});

describe('Quick Open `:` 模式', () => {
  it('⌃G 打开 → 只有 `:` 时提示当前行与行数范围,不移动光标;无工作区也可用', () => {
    const v = mountEditor();
    openGotoLine();
    render(<QuickOpenModal />);
    expect(input().value).toBe(':');
    expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe(
      '当前行：1，字符：4。键入要导航到的行号（介于 1 和 50 之间）。',
    );
    expect(cursorLine(v)).toBe(1);
  });

  // VSCode gotoLineQuickAccess updatePickerAndEditor:预览只 revealRangeInCenter + rangeHighlight 整行装饰,不移光标
  it('键入行号 → 实时预览(该行整行高亮、光标不动,焦点留在输入框);Enter → 关闭、清掉高亮并落到该行', async () => {
    const v = mountEditor();
    openGotoLine();
    render(<QuickOpenModal />);
    type(':30');
    expect(screen.getByRole('option').textContent).toBe('转到第 30 行。');
    await waitFor(() => expect(rangeHighlightOf(v)).toEqual(lineRange(v, 30)));
    expect(v.state.selection.main.head).toBe(3);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(useQuickOpenStore.getState().isOpen).toBe(false);
    expect(rangeHighlightOf(v)).toBeNull();
    await waitFor(() => expect(cursorLine(v)).toBe(30));
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    });
    expect(v.hasFocus).toBe(true);
  });

  it('`:行:列` → 落到该列', async () => {
    const v = mountEditor();
    openGotoLine();
    render(<QuickOpenModal />);
    type(':12:6');
    expect(screen.getByRole('option').textContent).toBe('转到第 12 行第 6 个字符。');
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect([cursorLine(v), cursorColumn(v)]).toEqual([12, 6]));
  });

  it('行号越界 → 夹到最后一行', async () => {
    const v = mountEditor();
    openGotoLine();
    render(<QuickOpenModal />);
    type(':300');
    expect(screen.getByRole('option').textContent).toBe('转到第 50 行。');
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(cursorLine(v)).toBe(50));
  });

  it('Esc 取消 → 高亮清掉,光标仍在打开前的位置', async () => {
    const v = mountEditor();
    openGotoLine();
    render(<QuickOpenModal />);
    type(':40');
    await waitFor(() => expect(rangeHighlightOf(v)).toEqual(lineRange(v, 40)));
    act(() => useQuickOpenStore.getState().close());
    expect(rangeHighlightOf(v)).toBeNull();
    expect(v.state.selection.main.head).toBe(3);
  });

  it('删掉 `:` 回到文件搜索 → 高亮同样清掉、光标在原位', async () => {
    const v = mountEditor();
    openGotoLine();
    render(<QuickOpenModal />);
    type(':40');
    await waitFor(() => expect(rangeHighlightOf(v)).toEqual(lineRange(v, 40)));
    type('40');
    expect(rangeHighlightOf(v)).toBeNull();
    expect(v.state.selection.main.head).toBe(3);
  });

  it('预览中模块还没落地就关闭 → 不留下高亮', async () => {
    const v = mountEditor();
    openGotoLine();
    render(<QuickOpenModal />);
    type(':40');
    act(() => useQuickOpenStore.getState().close());
    for (let i = 0; i < 3; i++) {
      await act(async () => new Promise((r) => requestAnimationFrame(() => r(undefined))));
    }
    expect(rangeHighlightOf(v)).toBeNull();
  });

  // 第 181 轮 B1:此前预览把光标移到目标行 → 进入折叠区即展开折叠(逐键输入经过的中间行号也会),Esc / Enter 都不恢复
  describe('折叠(10–30 行折叠)', () => {
    function mountFolded(): EditorView {
      const v = mountEditor(lines(200), codeFolding());
      act(() => v.dispatch({ effects: foldEffect.of({ from: v.state.doc.line(10).to, to: v.state.doc.line(30).to }) }));
      expect(foldedRanges(v.state).size).toBe(1);
      return v;
    }

    it('输入折叠内的 20 → 预览不展开折叠;Esc 后折叠仍在、光标不动', async () => {
      const v = mountFolded();
      openGotoLine();
      render(<QuickOpenModal />);
      type(':20');
      await waitFor(() => expect(rangeHighlightOf(v)).toEqual(lineRange(v, 20)));
      expect(foldedRanges(v.state).size).toBe(1);
      act(() => useQuickOpenStore.getState().close());
      expect(foldedRanges(v.state).size).toBe(1);
      expect(v.state.selection.main.head).toBe(3);
    });

    it('逐键输入 1 → 15 → 150(经过折叠内的 15)回车 → 第 10 行折叠仍在、光标在 150', async () => {
      const v = mountFolded();
      openGotoLine();
      render(<QuickOpenModal />);
      for (const q of [':1', ':15', ':150']) {
        type(q);
        const n = Number(q.slice(1));
        await waitFor(() => expect(rangeHighlightOf(v)).toEqual(lineRange(v, n)));
      }
      expect(foldedRanges(v.state).size).toBe(1);
      fireEvent.keyDown(input(), { key: 'Enter' });
      await waitFor(() => expect(cursorLine(v)).toBe(150));
      expect(foldedRanges(v.state).size).toBe(1);
    });

    it('Enter 到折叠内的行 → 光标落到该行,该折叠展开(VSCode 同:setSelection 进折叠区即展开)', async () => {
      const v = mountFolded();
      openGotoLine();
      render(<QuickOpenModal />);
      type(':20');
      fireEvent.keyDown(input(), { key: 'Enter' });
      await waitFor(() => expect(cursorLine(v)).toBe(20));
      expect(foldedRanges(v.state).size).toBe(0);
    });
  });

  it('没有活动文本编辑器 → 提示先打开文本编辑器,Enter 无动作', () => {
    openGotoLine();
    render(<QuickOpenModal />);
    type(':5');
    expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('请先打开文本编辑器，然后再转到行。');
    expect(screen.queryByRole('option')).toBeNull();
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(useQuickOpenStore.getState().isOpen).toBe(true);
  });

  // 编辑器组之外的文本编辑器(冲突比较两侧、搜索编辑器结果):转到行与文本命令同一规则 —— 作用于打开选择器前获焦的文本视图
  //(VSCode 差异编辑器里转到行作用于获焦的一侧)
  describe('打开前获焦的是编辑器组之外的文本视图', () => {
    let side: EditorView | null = null;
    function mountSide(readOnly: boolean): EditorView {
      registerTextCommandRunner(() => {}, (dom) => EditorView.findFromDOM(dom));
      const parent = document.createElement('div');
      document.body.appendChild(parent);
      side = new EditorView({
        state: EditorState.create({
          doc: lines(20),
          extensions: [EditorView.editorAttributes.of({ [TEXT_EDITOR_ATTR]: '' }), EditorState.readOnly.of(readOnly)],
        }),
        parent,
      });
      side.focus();
      return side;
    }
    afterEach(() => {
      side?.dom.remove();
      side?.destroy();
      side = null;
    });

    it('组里另有活动编辑器 → 跳的是获焦视图,组的编辑器不动;Enter 后关闭、焦点回到获焦视图', async () => {
      const v = mountEditor();
      const s = mountSide(false);
      openGotoLine();
      render(<QuickOpenModal />);
      expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe(
        '当前行：1，字符：1。键入要导航到的行号（介于 1 和 20 之间）。',
      );
      type(':3');
      fireEvent.keyDown(input(), { key: 'Enter' });
      expect(useQuickOpenStore.getState().isOpen).toBe(false);
      await waitFor(() => expect(cursorLine(s)).toBe(3));
      expect(v.state.selection.main.head).toBe(3);
      await act(async () => {
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      });
      expect(s.hasFocus).toBe(true);
    });

    it('只读一侧(组被挡住、没有活动视图)同样可跳转', async () => {
      const s = mountSide(true);
      openGotoLine();
      render(<QuickOpenModal />);
      type(':7');
      fireEvent.keyDown(input(), { key: 'Enter' });
      expect(useQuickOpenStore.getState().isOpen).toBe(false);
      await waitFor(() => expect(cursorLine(s)).toBe(7));
    });
  });

  // 第 269 轮:编辑器组被同 dock 组的面板挡住,与 ⇧⌘O 同一规则(isEditorGroupCoveredByEditorArea)。终端 / 输出 = 视图 → 照常
  //(VSCode 转到行作用于活动编辑器,与焦点在终端无关;dockview 把看不见的面板 DOM 摘下),Enter 先露出编辑器组再定位;
  // 设置页 = 编辑器(VSCode 活动编辑器是它)→ 提示先打开文本编辑器。此前终端挡住也提示、输入行号无反应
  describe('编辑器组被同 dock 组的面板挡住', () => {
    beforeAll(() => bootCorePlugins());
    afterAll(() => shutdownCorePlugins());
    let mru: { dispose(): void } | null = null;
    afterEach(() => {
      mru?.dispose();
      mru = null;
      setDockApi(null);
      vi.unstubAllGlobals();
    });

    function dockCoveredBy(v: EditorView, ...covers: string[]) {
      const api = createDock().api as DockviewApi;
      setDockApi(api);
      mru = trackGroupMru(api);
      const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
      // 同 dockview onlyWhenVisible:不可见时内容 DOM 摘下,露出时接回
      const parent = v.dom.parentElement!;
      editor.api.onDidVisibilityChange(({ isVisible }) => {
        if (isVisible) document.body.appendChild(parent);
        else parent.remove();
      });
      for (const component of covers)
        api.addPanel({ id: `cover-${component}`, component, title: component, position: { referencePanel: 'editor', direction: 'within' } });
      return { editorVisible: () => editor.api.isVisible };
    }

    it('终端挡住 → 提示当前行;输入 20 回车 → 先露出编辑器组,光标落到第 20 行', async () => {
      const v = mountEditor();
      const dock = dockCoveredBy(v, 'terminal');
      expect(v.dom.isConnected).toBe(false);
      openGotoLine();
      render(<QuickOpenModal />);
      expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe(
        '当前行：1，字符：4。键入要导航到的行号（介于 1 和 50 之间）。',
      );
      type(':20');
      fireEvent.keyDown(input(), { key: 'Enter' });
      expect(useQuickOpenStore.getState().isOpen).toBe(false);
      await waitFor(() => expect(cursorLine(v)).toBe(20));
      expect(dock.editorVisible()).toBe(true);
    });

    // 第 270 轮 A1:活动 tab 是搜索编辑器 → 目标是其结果区(VSCode SearchEditor.getControl(),与焦点无关);此前只认文本编辑器视图,提示先打开文本编辑器
    it('终端挡住搜索编辑器 → 提示当前行;输入 8 回车 → 先露出编辑器组,结果区光标落到第 8 行', async () => {
      const parent = document.createElement('div');
      document.body.appendChild(parent);
      const r = new EditorView({ state: EditorState.create({ doc: lines(30) }), parent });
      const SEARCH = '/w/s.code-search';
      useEditorStore.getState().openTab(createTab(SEARCH, ''));
      const unregister = registerSearchEditorHandle(SEARCH, 'editor', { focusNextResult: () => {}, resultView: () => r });
      try {
        const dock = dockCoveredBy(r, 'terminal');
        expect(r.dom.isConnected).toBe(false);
        openGotoLine();
        render(<QuickOpenModal />);
        expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe(
          '当前行：1，字符：1。键入要导航到的行号（介于 1 和 30 之间）。',
        );
        type(':8');
        fireEvent.keyDown(input(), { key: 'Enter' });
        expect(useQuickOpenStore.getState().isOpen).toBe(false);
        await waitFor(() => expect(cursorLine(r)).toBe(8));
        expect(dock.editorVisible()).toBe(true);
      } finally {
        unregister();
        r.dom.parentElement?.remove();
        r.destroy();
      }
    });

    // 第 284 轮 B 组:差异 tab 活动、焦点不在两侧正文(点状态栏光标位置项)→ 作用于「你的版本」(VSCode getCodeEditor 对差异编辑器取
    // 修改侧);此前提示先打开文本编辑器
    it('冲突比较差异 tab 挡住、焦点不在两侧 → 作用于「你的版本」,组里被挡住的编辑器不动', async () => {
      const v = mountEditor();
      const api = createDock().api as DockviewApi;
      setDockApi(api);
      mru = trackGroupMru(api);
      api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
      api.addPanel({
        id: conflictDiffPanelId(TAB),
        component: CONFLICT_DIFF_PANEL_TYPE,
        title: 'Diff',
        params: { tabId: TAB, groupId: 'editor', titleKey: CONFLICT_DIFF_TITLE_KEY, titleArgs: { name: 'a.ts' } },
        position: { referencePanel: 'editor', direction: 'within' },
      });
      const parent = document.createElement('div');
      document.body.appendChild(parent);
      const mine = new EditorView({ state: EditorState.create({ doc: lines(30) }), parent });
      const unregister = registerConflictDiffMineView(TAB, mine);
      try {
        openGotoLine();
        render(<QuickOpenModal />);
        expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe(
          '当前行：1，字符：1。键入要导航到的行号（介于 1 和 30 之间）。',
        );
        type(':12');
        fireEvent.keyDown(input(), { key: 'Enter' });
        expect(useQuickOpenStore.getState().isOpen).toBe(false);
        await waitFor(() => expect(cursorLine(mine)).toBe(12));
        expect(v.state.selection.main.head).toBe(3);
      } finally {
        unregister();
        parent.remove();
        mine.destroy();
      }
    });

    // 第 285 轮 A1:差异 tab 挡住编辑器组、而活动面板是终端(同组最前把差异 tab 也挡住 / 在右侧另一 dock 组获焦)→ 仍作用于「你的版本」,
    // 被挡住时 Enter 先露出差异 tab(VSCode 焦点在终端时转到行作用于差异编辑器修改侧);此前提示先打开文本编辑器
    it.each([
      ['同组终端在最前', 'within'],
      ['右侧另一 dock 组的终端获焦', 'right'],
    ] as const)('差异 tab 挡住编辑器组、%s → 作用于「你的版本」并露出差异 tab', async (_, direction) => {
      const v = mountEditor();
      const api = createDock().api as DockviewApi;
      setDockApi(api);
      mru = trackGroupMru(api);
      const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
      // 同 dockview onlyWhenVisible:不可见时内容 DOM 摘下,露出时接回(编辑器与差异 tab 两侧同理)
      const editorParent = v.dom.parentElement!;
      editor.api.onDidVisibilityChange(({ isVisible }) => {
        if (isVisible) document.body.appendChild(editorParent);
        else editorParent.remove();
      });
      const diff = api.addPanel({
        id: conflictDiffPanelId(TAB),
        component: CONFLICT_DIFF_PANEL_TYPE,
        title: 'Diff',
        params: { tabId: TAB, groupId: 'editor', titleKey: CONFLICT_DIFF_TITLE_KEY, titleArgs: { name: 'a.ts' } },
        position: { referencePanel: 'editor', direction: 'within' },
      });
      const parent = document.createElement('div');
      document.body.appendChild(parent);
      const mine = new EditorView({ state: EditorState.create({ doc: lines(30) }), parent });
      diff.api.onDidVisibilityChange(({ isVisible }) => {
        if (isVisible) document.body.appendChild(parent);
        else parent.remove();
      });
      api.addPanel({ id: 'cover-terminal', component: 'terminal', title: 'terminal', position: { referencePanel: diff.id, direction } });
      expect(api.activePanel?.id).toBe('cover-terminal');
      expect(diff.api.isVisible).toBe(direction === 'right');
      expect(v.dom.isConnected).toBe(false);
      const unregister = registerConflictDiffMineView(TAB, mine);
      try {
        openGotoLine();
        render(<QuickOpenModal />);
        expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe(
          '当前行：1，字符：1。键入要导航到的行号（介于 1 和 30 之间）。',
        );
        type(':12');
        fireEvent.keyDown(input(), { key: 'Enter' });
        expect(useQuickOpenStore.getState().isOpen).toBe(false);
        await waitFor(() => expect(cursorLine(mine)).toBe(12));
        expect(diff.api.isVisible).toBe(true);
        expect(v.state.selection.main.head).toBe(3);
      } finally {
        unregister();
        parent.remove();
        mine.destroy();
      }
    });

    it.each([['settings'], ['settings', 'terminal']])('%s 挡住(最后一个在最前)→ 提示先打开文本编辑器', (...covers) => {
      const v = mountEditor();
      dockCoveredBy(v, ...covers);
      openGotoLine();
      render(<QuickOpenModal />);
      type(':5');
      expect(document.querySelector('[data-picker-visible-count]')?.textContent).toBe('请先打开文本编辑器，然后再转到行。');
      fireEvent.keyDown(input(), { key: 'Enter' });
      expect(cursorLine(v)).toBe(1);
    });
  });
});
