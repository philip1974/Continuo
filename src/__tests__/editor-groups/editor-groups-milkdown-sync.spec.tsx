// @vitest-environment jsdom
// 真实 Crepe(不 mock):同一 Markdown 在两个编辑器组都用富文本编辑时,另一组的编辑以增量事务套进本组视图 ——
// 不重挂载,本组光标 / 选区随变化映射(VSCode:各编辑器保留自己的光标,别处编辑映射到本地位置),
// 本组撤销栈保留(只撤销本组自己的输入),套用的外部内容不再上抛。BDD: 见同目录 README.md「共享文档方案」。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import { undo, undoDepth } from '@milkdown/kit/prose/history';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { createTab, useEditorStore } from '../../stores/editor.store';

const instances = vi.hoisted(() => [] as CrepeType[]);

vi.mock('@milkdown/crepe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@milkdown/crepe')>();
  class RecordingCrepe extends mod.Crepe {
    constructor(...args: ConstructorParameters<typeof mod.Crepe>) {
      super(...args);
      instances.push(this);
    }
  }
  return { ...mod, Crepe: RecordingCrepe };
});

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

interface PmState {
  doc: { content: { size: number }; textContent: string };
  selection: { head: number; constructor: { create: (doc: object, pos: number) => unknown } };
  tr: { insertText: (text: string, pos: number) => unknown; setSelection: (s: unknown) => unknown };
}
interface PmView {
  state: PmState;
  dispatch: (tr: unknown) => void;
}

function viewOf(crepe: CrepeType): PmView {
  return crepe.editor.ctx.get<PmView, 'editorView'>('editorView');
}

async function waitMounted(): Promise<CrepeType> {
  for (let i = 0; i < 100; i++) {
    const crepe = instances.at(-1);
    if (crepe) {
      try {
        if (viewOf(crepe).state) {
          await act(async () => {
            await new Promise((r) => setTimeout(r, 0));
          });
          return crepe;
        }
      } catch {
        /* 尚未就绪 */
      }
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('Crepe 未挂载');
}

/** 文档里 `text` 之后的位置(只在文本节点里找)。 */
function posAfter(view: PmView, text: string): number {
  let found = -1;
  (view.state.doc as unknown as {
    descendants: (f: (n: { isText: boolean; text?: string }, pos: number) => boolean | void) => void;
  }).descendants((n, pos) => {
    if (found >= 0) return false;
    if (n.isText && n.text) {
      const i = n.text.indexOf(text);
      if (i >= 0) found = pos + i + text.length;
    }
  });
  if (found < 0) throw new Error(`no text ${text}`);
  return found;
}

afterEach(() => {
  cleanup();
  instances.length = 0;
});

describe('另一组编辑同一 Markdown → 本组 Milkdown 增量套用(真实 Crepe)', () => {
  it('不重挂载;本组光标随前面的插入后移;撤销只撤本组输入;套用内容不再上抛', async () => {
    const initial = '# Title\n\nbody\n';
    const onChange = vi.fn();
    const ui = (value: string) => (
      <MilkdownEditor tabId="/n.md" defaultValue={value} value={value} onChange={onChange} />
    );
    const { rerender } = render(ui(initial));
    const crepe = await waitMounted();
    const view = viewOf(crepe);

    // 本组:段落末尾输入 A(进撤销栈),上抛到 store
    const end = posAfter(view, 'body');
    const Sel = view.state.selection.constructor;
    view.dispatch(view.state.tr.setSelection(Sel.create(view.state.doc, end)));
    view.dispatch(view.state.tr.insertText('A', end));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1), { timeout: 3000 });
    const mine = onChange.mock.calls[0]![0] as string;
    expect(mine).toContain('bodyA');
    rerender(ui(mine)); // store 回流自己上抛的内容:不动视图
    const headAfterA = view.state.selection.head;
    expect(headAfterA).toBe(end + 1);

    // 另一组:标题里输入 R → store 内容变了
    const theirs = mine.replace('# Title', '# TitleR');
    await act(async () => {
      rerender(ui(theirs));
    });
    expect(instances).toHaveLength(1); // 未重挂载
    const same = viewOf(crepe);
    expect(same).toBe(view);
    expect(crepe.getMarkdown()).toContain('# TitleR');
    expect(crepe.getMarkdown()).toContain('bodyA');
    // 光标仍在 A 之后(随标题里多出的一个字符后移)
    expect(view.state.selection.head).toBe(headAfterA + 1);

    // 套用的外部内容不回抛
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(onChange).toHaveBeenCalledTimes(1);

    // 撤销栈保留,撤销只撤本组的 A,不撤另一组的 R
    expect(undoDepth(view.state as never)).toBeGreaterThan(0);
    undo(view.state as never, view.dispatch as never);
    expect(crepe.getMarkdown()).toContain('# TitleR');
    expect(crepe.getMarkdown()).not.toContain('bodyA');
  });

  it('只读预览同样增量套用,不重挂载', async () => {
    const ui = (value: string) => <MilkdownEditor tabId="/p.md" defaultValue={value} value={value} readonly />;
    const { rerender } = render(ui('# Title\n\nbody\n'));
    const crepe = await waitMounted();
    await act(async () => {
      rerender(ui('# Title\n\nbody more\n'));
    });
    expect(instances).toHaveLength(1);
    expect(crepe.getMarkdown()).toContain('body more');
  });

  it('磁盘重载只进一个组(活动组)的撤销栈,另一组清空撤销历史:两组各 ⌘Z 不把同一段文本插两遍', async () => {
    const id = '/r.md';
    const initial = '# Title\n\nbody\n';
    useEditorStore.setState({
      tabs: [],
      activeTabId: null,
      groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
      activeGroupId: 'editor',
      groupMru: ['editor'],
    });
    useEditorStore.getState().openTab(createTab(id, initial));
    useEditorStore.getState().splitGroup('editor', 'editor:2', id);
    useEditorStore.getState().setActiveGroup('editor');
    const ui = (value: string, epoch: number) => (
      <div>
        {['editor', 'editor:2'].map((g) => (
          <EditorGroupIdContext.Provider key={g} value={g}>
            <MilkdownEditor tabId={id} defaultValue={initial} value={value} reloadEpoch={epoch} />
          </EditorGroupIdContext.Provider>
        ))}
      </div>
    );
    const { rerender } = render(ui(initial, 0));
    await waitMounted();
    await vi.waitFor(() => expect(instances).toHaveLength(2));
    await waitMounted();
    const [own, other] = instances.map(viewOf) as [PmView, PmView];
    // 另一组先有自己的输入(在其撤销栈里)
    other.dispatch(other.state.tr.insertText('B', posAfter(other, 'body')));
    expect(undoDepth(other.state as never)).toBe(1);
    expect(undoDepth(own.state as never)).toBe(0);

    await act(async () => {
      rerender(ui('# Title\n\nalpha\n', 1));
    });
    expect(instances).toHaveLength(2); // 不重挂载
    expect(undoDepth(own.state as never)).toBe(1);
    expect(undoDepth(other.state as never)).toBe(0);
    // 另一组 ⌘Z:没有可撤的(不把重载盖掉的 B / 原文再插一遍)
    undo(other.state as never, other.dispatch as never);
    expect(other.state.doc.textContent).toBe('Titlealpha');
    // 活动组 ⌘Z 撤回重载前的内容
    undo(own.state as never, own.dispatch as never);
    expect(own.state.doc.textContent).toBe('Titlebody');
  });

  // 另存为覆盖别的组里开着的文件:发起组不记(EditorTab.reloadUndoSkipGroups,同 CodeEditor)。此前 Milkdown 没传 skip,记到了发起组,
  // 显示目标的组被清空撤销历史 —— 覆盖不可撤销、原有撤销历史全丢
  it('另存为覆盖(发起组在 skip 里):显示目标的另一组记下这一步,发起组不记', async () => {
    const id = '/s.md';
    const initial = '# Title\n\nbody\n';
    useEditorStore.setState({
      tabs: [],
      activeTabId: null,
      groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
      activeGroupId: 'editor',
      groupMru: ['editor'],
    });
    useEditorStore.getState().openTab(createTab(id, initial));
    useEditorStore.getState().splitGroup('editor', 'editor:2', id);
    useEditorStore.getState().setActiveGroup('editor');
    useEditorStore.setState((st) => ({ tabs: st.tabs.map((t) => (t.id === id ? { ...t, reloadUndoSkipGroups: ['editor'] } : t)) }));
    const ui = (value: string, epoch: number) => (
      <div>
        {['editor', 'editor:2'].map((g) => (
          <EditorGroupIdContext.Provider key={g} value={g}>
            <MilkdownEditor tabId={id} defaultValue={initial} value={value} reloadEpoch={epoch} />
          </EditorGroupIdContext.Provider>
        ))}
      </div>
    );
    const { rerender } = render(ui(initial, 0));
    await waitMounted();
    await vi.waitFor(() => expect(instances).toHaveLength(2));
    await waitMounted();
    const [origin, target] = instances.map(viewOf) as [PmView, PmView];
    await act(async () => {
      rerender(ui('# Title\n\nalpha\n', 1));
    });
    expect(undoDepth(target.state as never)).toBe(1);
    expect(undoDepth(origin.state as never)).toBe(0);
    undo(target.state as never, target.dispatch as never);
    expect(target.state.doc.textContent).toBe('Titlebody');
  });
});
