// @vitest-environment jsdom
// BDD:编辑器组内换 tab 后查找部件照 VSCode findController.onDidChangeModel —— 部件开着则在新文件上以不抢焦点方式重新显示,
// 查找词 / 替换词随组带过去,大小写 / 全字 / 正则 / 保留大小写窗口内共享;查找框 / 替换框与选项之间的 Tab 顺序照 VSCode findWidget。
// jsdom 平台非 mac:CodeMirror 的 Mod = Ctrl,快捷键取 Windows / Linux 变体。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { getSearchQuery, searchPanelOpen } from '@codemirror/search';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import {
  clearGroupFindStates,
  codeEditorFind,
  findInSelectionActive,
  groupFindSync,
  openFindPanel,
  preserveCaseActive,
  restoreGroupFind,
  toggleFindInSelection,
  togglePreserveCase,
  toggleSearchOption,
} from '../../panels/Editor/codemirror-find';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import { ThemeContext } from '../../theme/ThemeProvider';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

const A = '/w/a.txt';
const B = '/w/b.txt';
const TEXT = 'foo Foo bar\nfoo\n';

function openTabs(...paths: string[]): void {
  useEditorStore.setState({ tabs: paths.map((p) => createTab(p, TEXT)), activeTabId: paths[0] ?? null, viewRefs: new Map() });
}

/** 组内切到 tabId(父按 tab id 换 key 重挂 CodeEditor)。 */
function mount(tabId: string, value = TEXT): { view: EditorView; unmount: () => void } {
  const utils = render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor key={tabId} tabId={tabId} value={value} fileName={tabId} />
    </ThemeContext.Provider>,
  );
  const el = utils.container.querySelector<HTMLElement>('.cm-editor');
  if (!el) throw new Error('no .cm-editor');
  return { view: EditorView.findFromDOM(el)!, unmount: utils.unmount };
}

function field(view: EditorView, name: string): HTMLInputElement {
  const el = view.dom.querySelector<HTMLInputElement>(`.cm-search input[name="${name}"]`);
  if (!el) throw new Error(`no field ${name}`);
  return el;
}

/** 查找框 / 替换框输入(input 事件即提交)。 */
function type(view: EditorView, name: 'search' | 'replace', text: string): void {
  act(() => {
    const input = field(view, name);
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  clearEditorViewStates();
  clearGroupFindStates();
  openTabs(A, B);
  // 输入时跳到匹配要量坐标(jsdom 没有)
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

describe('编辑器组内换 tab:查找部件(VSCode findController.onDidChangeModel)', () => {
  it('a 打开查找、输入 foo、开区分大小写 → 切到 b:面板仍开、查找词 foo、区分大小写开,焦点不进查找框', () => {
    const a = mount(A);
    act(() => void openFindPanel(a.view));
    type(a.view, 'search', 'foo');
    type(a.view, 'replace', 'qux');
    act(() => void toggleSearchOption('caseSensitive')(a.view));
    a.view.focus();
    a.unmount();

    const b = mount(B);
    expect(searchPanelOpen(b.view.state)).toBe(true);
    expect(field(b.view, 'search').value).toBe('foo');
    expect(field(b.view, 'replace').value).toBe('qux');
    expect(field(b.view, 'case').checked).toBe(true);
    const q = getSearchQuery(b.view.state);
    expect([q.search, q.replace, q.caseSensitive]).toEqual(['foo', 'qux', true]);
    expect(document.activeElement).not.toBe(field(b.view, 'search'));
    // 计数按新文件与选项(区分大小写:2 个 foo)
    expect(b.view.dom.querySelector('.cm-search-count')?.textContent).toMatch(/2/);
  });

  it('b 里关掉面板 → 切回 a(a 自己的状态里面板开着)也不显示;查找词仍带过去', () => {
    const a = mount(A);
    act(() => void openFindPanel(a.view));
    type(a.view, 'search', 'bar');
    a.unmount();
    const b = mount(B);
    type(b.view, 'search', 'foo');
    act(() => {
      field(b.view, 'search').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(searchPanelOpen(b.view.state)).toBe(false);
    b.unmount();

    const a2 = mount(A);
    expect(searchPanelOpen(a2.view.state)).toBe(false);
    expect(getSearchQuery(a2.view.state).search).toBe('foo');
  });

  it('面板从没打开过 → 切 tab 不打开', () => {
    mount(A).unmount();
    const b = mount(B);
    expect(searchPanelOpen(b.view.state)).toBe(false);
  });

  it('保留大小写跨 tab 共享;在选区中查找的范围换文件后清掉(VSCode searchScope = null)', () => {
    const a = mount(A);
    act(() => void openFindPanel(a.view));
    act(() => void togglePreserveCase(a.view));
    a.unmount();
    const b = mount(B);
    expect(preserveCaseActive(b.view)).toBe(true);
    act(() => {
      b.view.dispatch({ selection: { anchor: 0, head: 7 } });
      toggleFindInSelection(b.view);
    });
    expect(findInSelectionActive(b.view.state)).toBe(true);
    b.unmount();
    const b2 = mount(B);
    expect(searchPanelOpen(b2.view.state)).toBe(true);
    expect(findInSelectionActive(b2.view.state)).toBe(false);
    expect(getSearchQuery(b2.view.state).test).toBeUndefined();
  });

  it('编辑器组关闭后丢弃该组的查找状态:之后复用同一组 id 的新组不弹出查找面板、不带旧查找词;其它组不受影响', () => {
    const G2 = 'editor:2';
    const viewIn = (groupId: string): EditorView => {
      const v = new EditorView({
        state: EditorState.create({ doc: TEXT, extensions: [codeEditorFind, groupFindSync(groupId)] }),
        parent: document.body,
      });
      restoreGroupFind(v);
      return v;
    };
    const g1 = viewIn(PRIMARY_EDITOR_GROUP_ID);
    act(() => void openFindPanel(g1));
    type(g1, 'search', 'foo');
    g1.destroy();
    expect(useEditorStore.getState().splitGroup(PRIMARY_EDITOR_GROUP_ID, G2, A)).toBe(true);
    const g2 = viewIn(G2);
    act(() => void openFindPanel(g2));
    type(g2, 'search', 'zzz');
    g2.destroy();
    act(() => useEditorStore.getState().removeGroup(G2, 'all'));
    expect(useEditorStore.getState().splitGroup(PRIMARY_EDITOR_GROUP_ID, G2, A)).toBe(true);
    const reused = viewIn(G2);
    expect(searchPanelOpen(reused.state)).toBe(false);
    expect(getSearchQuery(reused.state).search).toBe('');
    reused.destroy();
    act(() => useEditorStore.getState().removeGroup(G2, 'all'));
    const g1b = viewIn(PRIMARY_EDITOR_GROUP_ID);
    expect(searchPanelOpen(g1b.state)).toBe(true);
    expect(getSearchQuery(g1b.state).search).toBe('foo');
    g1b.destroy();
  });

  it('同一窗口切换文件夹 / 关闭文件夹后丢弃各组的查找状态(VSCode 换文件夹重载窗口):同 id 组不弹出查找面板、不带旧查找词;选项仍共享;同一文件夹不丢', () => {
    const viewIn = (groupId: string): EditorView => {
      const v = new EditorView({
        state: EditorState.create({ doc: TEXT, extensions: [codeEditorFind, groupFindSync(groupId)] }),
        parent: document.body,
      });
      restoreGroupFind(v);
      return v;
    };
    const find = (text: string): void => {
      const v = viewIn(PRIMARY_EDITOR_GROUP_ID);
      act(() => void openFindPanel(v));
      type(v, 'search', text);
      v.destroy();
    };
    useWorkspaceStore.setState({ root: null });
    act(() => useWorkspaceStore.getState().setRoot('/ws1'));
    find('secret');
    const opt = viewIn(PRIMARY_EDITOR_GROUP_ID);
    act(() => void toggleSearchOption('caseSensitive')(opt));
    opt.destroy();
    act(() => useWorkspaceStore.getState().setRoot('/ws1'));
    const same = viewIn(PRIMARY_EDITOR_GROUP_ID);
    expect(searchPanelOpen(same.state)).toBe(true);
    expect(getSearchQuery(same.state).search).toBe('secret');
    same.destroy();

    act(() => useWorkspaceStore.getState().setRoot('/ws2'));
    const switched = viewIn(PRIMARY_EDITOR_GROUP_ID);
    expect(searchPanelOpen(switched.state)).toBe(false);
    expect(getSearchQuery(switched.state).search).toBe('');
    expect(getSearchQuery(switched.state).caseSensitive).toBe(true);
    switched.destroy();

    find('again');
    act(() => useWorkspaceStore.getState().setRoot(null));
    const closed = viewIn(PRIMARY_EDITOR_GROUP_ID);
    expect(searchPanelOpen(closed.state)).toBe(false);
    expect(getSearchQuery(closed.state).search).toBe('');
    closed.destroy();
  });

  it('不属于编辑器组的视图(对比视图等)不参与', () => {
    const a = mount(A);
    act(() => void openFindPanel(a.view));
    type(a.view, 'search', 'foo');
    a.unmount();
    const other = mount('/w/not-in-group.txt');
    expect(searchPanelOpen(other.view.state)).toBe(false);
  });
});

describe('查找框 / 替换框 Tab 顺序(VSCode findWidget)', () => {
  function tab(view: EditorView, name: string, shiftKey = false): boolean {
    const ev = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    act(() => {
      field(view, name).focus();
      field(view, name).dispatchEvent(ev);
    });
    return ev.defaultPrevented;
  }

  it('查找框 Tab → 替换框;替换框 Tab → 区分大小写、⇧Tab → 查找框;区分大小写 ⇧Tab → 替换框;正则 Tab → 保留大小写', () => {
    const { view } = mount(A);
    act(() => void openFindPanel(view));
    expect(tab(view, 'search')).toBe(true);
    expect(document.activeElement).toBe(field(view, 'replace'));
    expect(tab(view, 'replace')).toBe(true);
    expect(document.activeElement).toBe(field(view, 'case'));
    expect(tab(view, 'replace', true)).toBe(true);
    expect(document.activeElement).toBe(field(view, 'search'));
    expect(tab(view, 'case', true)).toBe(true);
    expect(document.activeElement).toBe(field(view, 'replace'));
    expect(tab(view, 're')).toBe(true);
    expect(document.activeElement).toBe(field(view, 'preserveCase'));
    // 其余按 DOM 顺序(不拦)
    expect(tab(view, 'search', true)).toBe(false);
    expect(tab(view, 'case')).toBe(false);
  });

  it('只读文档(无替换框):查找框 Tab → 区分大小写;区分大小写 ⇧Tab / 正则 Tab 按 DOM 顺序', () => {
    const view = new EditorView({
      state: EditorState.create({ doc: 'foo\n', extensions: [codeEditorFind, EditorState.readOnly.of(true)] }),
      parent: document.body,
    });
    act(() => void openFindPanel(view));
    expect(tab(view, 'search')).toBe(true);
    expect(document.activeElement).toBe(field(view, 'case'));
    expect(tab(view, 'case', true)).toBe(false);
    expect(tab(view, 're')).toBe(false);
    view.destroy();
  });
});
