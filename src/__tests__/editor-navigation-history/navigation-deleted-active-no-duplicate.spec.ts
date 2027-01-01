// @vitest-environment jsdom
// BDD: editor-navigation-history / 第 6 条:活动文件被外部删除(tab 保留、条目剔除)后点回上一个文件的 tab(后台 tab 视图未挂载)→
// 不另记只记文件的一条,⌃- 一次就回到更早的文件。VSCode onSelectionAwareEditorNavigation:无选区且与栈当前条同一编辑器 → 不压栈。(边界审计第 316 轮)
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';

const mocks = vi.hoisted(() => ({ readFile: vi.fn() }));
vi.mock('../../panels/Editor/editor-file-deps', () => ({
  editorFileDeps: { fs: { readFile: mocks.readFile, writeFile: vi.fn() } },
}));

import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { createTab, groupActiveTabIdOf, useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { navigateBack, navigationStack, resetNavigationHistory } from '@/panels/Editor/navigation-history';
import { navigationHistoryExtension } from '@/panels/Editor/codemirror-navigation-history';

const [A, X, B] = ['/w/a.ts', '/w/x.ts', '/w/b.ts'] as const;
const DOC = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\n');
const st = () => useEditorStore.getState();
const entries = (): string[] => navigationStack().entries.map((e) => `${e.path}${e.selection ? `@${e.selection.line}` : ''}`);
const views: { tab: string; view: EditorView }[] = [];
function mountView(tab: string, line = 1): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const state = EditorState.create({
    doc: DOC,
    selection: EditorSelection.cursor(EditorState.create({ doc: DOC }).doc.line(line).from),
    extensions: navigationHistoryExtension(tab, 'editor'),
  });
  const view = new EditorView({ state, parent });
  st().registerView(tab, view, 'editor');
  views.push({ tab, view });
  return view;
}
function unmount(tab: string): void {
  const i = views.findIndex((v) => v.tab === tab);
  const { view } = views.splice(i, 1)[0]!;
  st().unregisterView(tab, view);
  view.dom.remove();
  view.destroy();
}
const moveTo = (view: EditorView, line: number) =>
  view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, userEvent: 'select' });

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  resetNavigationHistory();
});
afterEach(() => {
  for (const { tab, view } of views.splice(0)) {
    st().unregisterView(tab, view);
    view.dom.remove();
    view.destroy();
  }
});

describe('活动文件被外部删除后切回上一个文件', () => {
  it('不另记只记文件的一条;⌃- 一次回到 a.ts', async () => {
    st().openTab(createTab(A, DOC));
    moveTo(mountView(A), 5);
    unmount(A);
    st().openTab(createTab(X, DOC));
    moveTo(mountView(X), 3);
    unmount(X);
    st().openTab(createTab(B, DOC));
    moveTo(mountView(B), 3);
    expect(entries()).toEqual([`${A}@5`, `${X}@3`, `${B}@3`]);
    st().markPathsDeleted([B]);
    expect(entries()).toEqual([`${A}@5`, `${X}@3`]);
    st().switchTab(X);
    expect(entries()).toEqual([`${A}@5`, `${X}@3`]);
    await navigateBack();
    expect(groupActiveTabIdOf(st(), 'editor')).toBe(A);
  });
});
