// @vitest-environment jsdom
// BDD: editor-go-to-definition / 位置超出目标文档:夹到末行 / 行尾(边界审计第 198 轮)
// 转到定义 / 定义选择器 / 「查找文件引用」选中的位置已过时(结果给出之后目标文件变短):夹到文档范围,不是打开后原地不动且无提示
//(VSCode 打开时由模型校正选区;同搜索结果、终端链接、⌘P「文件:行」)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';

const mocks = vi.hoisted(() => ({ readFile: vi.fn() }));
vi.mock('../../panels/Editor/editor-file-deps', () => ({
  editorFileDeps: { fs: { readFile: mocks.readFile, writeFile: vi.fn() } },
}));
// 引擎 chunk 预热与本规范无关(视图由下方 mountView 模拟挂载)
vi.mock('../../panels/Editor/editor-engine-loaders', async (orig) => ({
  ...(await orig<object>()),
  preloadCodeEditorEngine: () => Promise.resolve(),
}));

import { createTab, useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { resetNavigationHistory } from '@/panels/Editor/navigation-history';
import { goToLocation } from '@/panels/Editor/go-to-definition';
import {
  __resetMarkdownRevealForTest,
  registerMarkdownReveal,
  type MarkdownRevealTarget,
} from '@/panels/Editor/markdown-reveal-registry';
import type { TsLocation } from '../../../electron/shared/ts-language';

const [A, B, MD] = ['/w/a.ts', '/w/short.ts', '/w/note.md'] as const;
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
const SHORT = lines(20);
const st = () => useEditorStore.getState();
const loc = (path: string, line: number, column: number): TsLocation => ({ path, line, column, endLine: line, endColumn: column, preview: '' });

const views = new Map<string, EditorView>();
function mountView(tab: string): void {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const content = st().tabs.find((t) => t.id === tab)?.content ?? '';
  const view = new EditorView({ state: EditorState.create({ doc: content }), parent });
  st().registerView(tab, view, 'editor');
  views.set(tab, view);
}
function unmountView(tab: string): void {
  const view = views.get(tab);
  if (!view) return;
  views.delete(tab);
  st().unregisterView(tab, view);
  view.dom.remove();
  view.destroy();
}
const cursorLine = (tab: string): number => {
  const view = views.get(tab)!;
  return view.state.doc.lineAt(view.state.selection.main.head).number;
};

let stopAutoMount: () => void = () => {};
beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  mocks.readFile.mockReset();
  mocks.readFile.mockResolvedValue({ ok: true, data: SHORT });
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  resetNavigationHistory();
  __resetMarkdownRevealForTest();
  st().openTab(createTab(A, lines(400)));
  mountView(A);
  // 编辑器面板的替身:活动 tab 变了 → 卸载旧视图、挂载新视图
  stopAutoMount = useEditorStore.subscribe((s, prev) => {
    if (s.activeTabId === prev.activeTabId) return;
    if (prev.activeTabId) unmountView(prev.activeTabId);
    const id = s.activeTabId;
    if (id && !views.has(id)) queueMicrotask(() => views.has(id) || mountView(id));
  });
});
afterEach(async () => {
  stopAutoMount();
  await Promise.resolve();
  for (const tab of [...views.keys()]) unmountView(tab);
  __resetMarkdownRevealForTest();
  st().setMode('source');
});

describe('位置超出目标文档(结果过时)→ 夹到文档末行', () => {
  it('转到定义的直接跳转:目标文件只有 20 行,定义在第 300 行 → 光标在第 20 行', async () => {
    expect(await goToLocation(loc(B, 300, 4), 'nearTopIfOutside')).toBe(true);
    expect(st().activeTabId).toBe(B);
    expect(cursorLine(B)).toBe(20);
  });

  it('选择器里选中(定义 / 文件引用):目标已打开且变短 → 光标在第 20 行', async () => {
    st().openTab(createTab(B, SHORT));
    await Promise.resolve();
    st().switchTab(A);
    await Promise.resolve();
    expect(await goToLocation(loc(B, 300, 4))).toBe(true);
    expect(cursorLine(B)).toBe(20);
  });

  it('文件引用落在以编辑模式打开的 Markdown 里:定位请求的行不超过文档行数', async () => {
    st().setMode('edit');
    const asked: MarkdownRevealTarget[] = [];
    registerMarkdownReveal(
      MD,
      (target) => {
        asked.push(target);
        return target.line > 20 ? 'out-of-range' : 'applied';
      },
      'editor',
    );
    expect(await goToLocation(loc(MD, 300, 1))).toBe(true);
    expect(asked.map((target) => target.line)).toEqual([20]);
  });
});
