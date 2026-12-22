// @vitest-environment jsdom
// 光标在文件末尾时外部追加 → 光标跟到新末尾(VSCode AlwaysGrowsWhenTypingAtEdges + collapseToEnd);别处的光标照常映射;不滚动。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { EditorSelection, EditorState } from '@codemirror/state';
import { selectionGrowingAtEdges } from '../../panels/Editor/minimal-change';
import type { EditorView } from 'codemirror';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

const views = new Map<string, unknown>();
vi.mock('@/stores/editor.store', () => ({
  useEditorStore: Object.assign(() => undefined, {
    getState: () => ({
      registerView: (id: string, v: unknown) => views.set(id, v),
      unregisterView: (id: string) => views.delete(id),
      tabs: [],
    }),
  }),
  reloadUndoGroupOf: () => null,
  editorGroupsOf: () => [], // editor-focus-registry 卸载时查 tab 是否仍在组里
}));

import { CodeEditor } from '../../panels/Editor/CodeEditor';

afterEach(() => {
  cleanup();
  views.clear();
});

function setup(initial: string) {
  const r = render(<CodeEditor tabId="log" value={initial} fileName="app.log" />);
  const view = views.get('log') as EditorView;
  let epoch = 0;
  // 磁盘重载(reloadEpoch 递增)/ 另一组的内容同步(epoch 不变)
  const reload = (next: string) => r.rerender(<CodeEditor tabId="log" value={next} fileName="app.log" reloadEpoch={++epoch} />);
  const sync = (next: string) => r.rerender(<CodeEditor tabId="log" value={next} fileName="app.log" reloadEpoch={epoch} />);
  return { view, reload, sync };
}

describe('外部追加时光标跟随', () => {
  it('光标在末尾 → 外部追加后在新末尾;不发滚动请求', () => {
    const initial = 'l1\nl2\n';
    const { view, reload } = setup(initial);
    view.dispatch({ selection: { anchor: initial.length } });
    const dispatch = vi.spyOn(view, 'dispatch');
    reload(`${initial}l3\nl4\n`);
    expect(view.state.selection.main.head).toBe(view.state.doc.length);
    expect(view.state.selection.main.empty).toBe(true);
    const tr = dispatch.mock.calls.map((c) => c[0] as { scrollIntoView?: boolean; effects?: unknown });
    expect(tr.some((spec) => spec.scrollIntoView === true)).toBe(false);
  });

  it('光标在中部 → 不动', () => {
    const initial = 'l1\nl2\n';
    const { view, reload } = setup(initial);
    view.dispatch({ selection: { anchor: 2 } });
    reload(`${initial}l3\n`);
    expect(view.state.selection.main.head).toBe(2);
  });

  // 中部插入整行写成「上一行行尾插入 `\n` + 该行」:此前停在上一行行尾的光标被拖进新插入的行、选到行尾的选区被扩大
  it('外部在中部插入整行:上一行行尾的光标 / 选到行尾的选区不动', () => {
    const initial = 'alpha\ngamma\nzeta\n';
    const { view, reload } = setup(initial);
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(5), EditorSelection.range(6, 11)]) });
    reload('alpha\nbeta\ngamma\ndelta\nzeta\n');
    expect(view.state.selection.ranges.map((r) => view.state.sliceDoc(0, r.anchor).split('\n').pop() + '|' + view.state.sliceDoc(r.from, r.to))).toEqual(['alpha|', '|gamma']);
  });

  // 另一组(Markdown 编辑模式等)经内容同步来的修改是真实输入:行尾回车后输入,停在行尾的光标跟随(同原始修改路径)
  it('另一组经内容同步(不是重载)在行尾回车输入:停在行尾的光标跟随', () => {
    const { view, sync } = setup('ab\ncd\n');
    view.dispatch({ selection: { anchor: 2 } });
    sync('ab\nX\ncd\n');
    expect(view.state.sliceDoc(0, view.state.selection.main.head)).toBe('ab\nX');
  });

  it('外部在行中间插入以换行开头的内容(不是整行):插入点上的光标照常跟随', () => {
    const { view, reload } = setup('abcd\n');
    view.dispatch({ selection: { anchor: 2 } });
    reload('ab\nZcd\n');
    expect(view.state.sliceDoc(0, view.state.selection.main.head)).toBe('ab\nZ');
  });

  // 另一组的原始修改是真实输入:行尾回车与行尾输入字符一样,停在那里的光标跟随(VSCode 多视图从标记恢复光标)
  it('套用另一组的行尾回车(不是重载):停在行尾的光标跟随', () => {
    const state = EditorState.create({ doc: 'alpha\nbeta\n', selection: { anchor: 5 } });
    const changes = state.changes({ from: 5, insert: '\n' });
    expect(selectionGrowingAtEdges(state.selection, changes).main.head).toBe(6);
    expect(selectionGrowingAtEdges(state.selection, changes, state.doc).main.head).toBe(5);
  });

  it('多光标各自判断:末尾的跟随,别处的不动', () => {
    const initial = 'aaa\nbbb\n';
    const { view, reload } = setup(initial);
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(initial.length)], 0),
    });
    reload(`${initial}ccc\n`);
    const heads = view.state.selection.ranges.map((r) => r.head);
    expect(heads).toEqual([1, view.state.doc.length]);
    expect(view.state.selection.mainIndex).toBe(0);
  });

  it('非空选区末端恰是插入点 → 插入的文本并入选区', () => {
    const initial = 'head\ntail';
    const { view, reload } = setup(initial);
    view.dispatch({ selection: { anchor: 5, head: initial.length } });
    reload(`${initial} more`);
    expect(view.state.selection.main.from).toBe(5);
    expect(view.state.selection.main.to).toBe(view.state.doc.length);
  });
});
