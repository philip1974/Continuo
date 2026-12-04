// @vitest-environment jsdom
// BDD: editor-undo-stops —— 重做后的选区是那一步编辑完成时的选区(VSCode SingleModelEditStackElement.redo → afterCursorState),
// 不是撤销前选区按改动映射的结果:自动闭合 / 回车 / 行命令 / 块注释后 ⌘Z → ⇧⌘Z,接着输入落在编辑完成时的光标处。键表、
// beforeinput historyRedo、菜单 / 命令分派(runEditUndoRedo)三个入口一致。真实 EditorView(codeEditorBasicSetup)。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { insertNewlineAndIndent, undo } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { useKeybindingsStore } from '@/plugins/keybindings/keybindings-store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands } from '@/panels/Editor/codemirror-text-commands';
import { runEditUndoRedo } from '@/shell/menu-commands';

const views: { tabId: string; view: EditorView }[] = [];

function mount(doc: string, selection: EditorSelection, lang: Extension = javascript()): EditorView {
  const tabId = `/w/${views.length}.js`;
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection,
      extensions: [EditorState.allowMultipleSelections.of(true), codeEditorBasicSetup, codeEditorTextCommands(), lang],
    }),
    parent,
  });
  useEditorStore.getState().openTab(createTab(tabId, doc), { groupId: 'editor' });
  useEditorStore.getState().registerView(tabId, view, 'editor');
  views.push({ tabId, view });
  return view;
}
const at = (pos: number): EditorSelection => EditorSelection.single(pos);

/** 按键输入(同 CodeMirror 处理 beforeinput:userEvent input.type),每个光标处插入。 */
function type(v: EditorView, s: string): void {
  for (const ch of s) v.dispatch(v.state.replaceSelection(ch), { userEvent: 'input.type' });
}
/** 经键表输入一个字符(走 inputHandler:自动闭合 / 包裹选区),没被处理时按普通输入。 */
function typeChar(v: EditorView, ch: string): void {
  const { from, to } = v.state.selection.main;
  const handled = v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, () => v.state.update({ changes: { from, to, insert: ch } })));
  if (!handled) type(v, ch);
}
const text = (v: EditorView): string => v.state.doc.toString();
const run = (id: string): Promise<void> => coApp.commands.execute(id);

type RedoEntry = (v: EditorView) => void;
const ENTRIES: [string, RedoEntry][] = [
  // jsdom 非 mac:CodeMirror 键表的 Mod-y(mac 为 ⇧⌘Z,同一绑定)
  ['键表', (v) => void runScopeHandlers(v, new KeyboardEvent('keydown', { key: 'y', ctrlKey: true }), 'editor')],
  [
    'beforeinput historyRedo(原生撤销管理器)',
    (v) => void v.contentDOM.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true })),
  ],
  [
    '菜单 / 命令分派(runEditUndoRedo)',
    (v) => {
      v.contentDOM.focus();
      runEditUndoRedo({ op: 'redo', fromPopout: false });
    },
  ],
];

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useKeybindingsStore.setState({ overrides: {} });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

afterEach(() => {
  cleanup();
  for (const { tabId, view } of views.splice(0)) {
    useEditorStore.getState().unregisterView(tabId, view);
    view.destroy();
  }
  document.body.innerHTML = '';
});

/** 做一步编辑,记下编辑完成时的选区;⌘Z 后经 entry 重做,文档与选区都回到编辑完成时。 */
async function expectRedoRestoresEditSelection(v: EditorView, edit: () => unknown, entry: RedoEntry): Promise<void> {
  await edit();
  const doc = text(v);
  const after = v.state.selection;
  expect(undo(v)).toBe(true);
  expect(text(v)).not.toBe(doc);
  entry(v);
  expect(text(v)).toBe(doc);
  expect(v.state.selection.toJSON()).toEqual(after.toJSON());
}

describe('重做后选区 = 编辑完成时的选区(VSCode afterCursorState)', () => {
  for (const [name, entry] of ENTRIES) {
    describe(`入口:${name}`, () => {
      it('f 后输入 ( 自动闭合 → ⌘Z → 重做 → 输入 x:得 f(x)', async () => {
        const v = mount('f', at(1));
        await expectRedoRestoresEditSelection(v, () => typeChar(v, '('), entry);
        type(v, 'x');
        expect(text(v)).toBe('f(x)');
      });

      it('bbbb 行尾 ⇧⌘K 后输入 X → ⌘Z 两次 → 重做 → 输入 Y:得 ccY', async () => {
        const v = mount('bbbb\ncc', at(4));
        await run('editor.action.deleteLines');
        type(v, 'X');
        expect(text(v)).toBe('ccX');
        undo(v);
        undo(v);
        expect(text(v)).toBe('bbbb\ncc');
        entry(v);
        type(v, 'Y');
        expect(text(v)).toBe('ccY');
      });
    });
  }

  it('输入 ( 后接着输入 x(同一步):重做后光标在 x 之后', async () => {
    const v = mount('f', at(1));
    await expectRedoRestoresEditSelection(
      v,
      () => {
        typeChar(v, '(');
        type(v, 'x');
      },
      ENTRIES[0]![1],
    );
    expect(v.state.selection.main.head).toBe(3);
  });

  it('{|} 中回车:重做后光标在缩进后的空行上', async () => {
    const v = mount('{}', at(1));
    await expectRedoRestoresEditSelection(v, () => insertNewlineAndIndent(v), ENTRIES[0]![1]);
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(2);
  });

  it('⌘Enter(在下方插入行):重做后光标在新行', async () => {
    const v = mount('abc\ndef', at(1));
    await expectRedoRestoresEditSelection(v, () => run('editor.action.insertLineAfter'), ENTRIES[0]![1]);
    expect(v.state.selection.main.head).toBe(4);
  });

  it('⇧⌘K:重做后光标在删除后的行上(保持列)', async () => {
    const v = mount('bbbb\ncc', at(4));
    await expectRedoRestoresEditSelection(v, () => run('editor.action.deleteLines'), ENTRIES[0]![1]);
    expect(v.state.selection.main.head).toBe(2);
  });

  it('空光标 ⇧⌥A(块注释):重做后光标在注释符中间', async () => {
    const v = mount('abc', at(1));
    await expectRedoRestoresEditSelection(v, () => run('editor.action.blockComment'), ENTRIES[0]![1]);
  });

  describe('不回归', () => {
    it('普通打字:重做后光标在打的字之后', async () => {
      const v = mount('ab', at(1));
      await expectRedoRestoresEditSelection(v, () => type(v, 'xyz'), ENTRIES[0]![1]);
      expect(v.state.selection.main.head).toBe(4);
    });

    it('有选区时输入 ( 包裹:重做后仍选中被包裹的文字', async () => {
      const v = mount('abc', EditorSelection.single(0, 3));
      await expectRedoRestoresEditSelection(v, () => typeChar(v, '('), ENTRIES[0]![1]);
      expect(text(v)).toBe('(abc)');
    });

    it('⇧⌥↓(向下复制行)', async () => {
      const v = mount('abc\ndef', at(1));
      await expectRedoRestoresEditSelection(v, () => run('editor.action.copyLinesDownAction'), ENTRIES[0]![1]);
    });

    it('多光标同时输入 (:重做后每个光标都在括号中间', async () => {
      const v = mount('a\nb', EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)]));
      await expectRedoRestoresEditSelection(v, () => typeChar(v, '('), ENTRIES[0]![1]);
      type(v, 'x');
      expect(text(v)).toBe('a(x)\nb(x)');
    });

    it('编辑后移动过光标:重做照旧用编辑完成时的选区', async () => {
      const v = mount('f', at(1));
      typeChar(v, '(');
      const after = v.state.selection;
      v.dispatch({ selection: at(0), userEvent: 'select' });
      undo(v);
      ENTRIES[0]![1](v);
      expect(v.state.selection.eq(after)).toBe(true);
    });

    it('重做后 ⌘U(光标撤销)不做事:补设选区不算一次光标移动(VSCode 内容变化清空光标撤销栈)', async () => {
      const v = mount('f', at(1));
      typeChar(v, '(');
      const after = v.state.selection;
      undo(v);
      ENTRIES[0]![1](v);
      expect(v.state.selection.eq(after)).toBe(true);
      await run('cursorUndo');
      expect(v.state.selection.eq(after)).toBe(true);
    });

    it('撤销 → 重做 → 撤销 → 重做:每次重做选区都是编辑完成时的', async () => {
      const v = mount('f', at(1));
      typeChar(v, '(');
      const after = v.state.selection;
      for (let i = 0; i < 2; i++) {
        undo(v);
        expect(text(v)).toBe('f');
        ENTRIES[0]![1](v);
        expect(v.state.selection.eq(after)).toBe(true);
      }
    });
  });
});
