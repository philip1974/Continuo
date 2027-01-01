// @vitest-environment jsdom
// BDD: editor-auto-closing / 光标后正是自动补上的右引号时键入同一个引号 → 越过它(不论语法树把它解析成什么);
// 对象字面量里键入 `a("")`(方法简写处语法树把自动补上的右引号当成新字符串的开头)此前插入一对引号得 `a(""|"")`。
// VSCode 依据:cursorTypeEditOperations.ts typeWithInterceptors 先判 AutoClosingOvertypeOperation(isAutoClosingOvertype:
// 光标后字符在 autoClosedCharacters 里即越过),再判 AutoClosingOpenCharTypeOperation;越过不看 token。(边界审计第 303 轮)
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, loadedLanguage, pickLanguage } from '../../panels/Editor/CodeEditor';

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(CodeMirror 测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

async function languageFor(file: string): Promise<Extension> {
  const desc = languageDescriptionFor(file);
  return desc ? loadedLanguage(file, await desc.load()) : pickLanguage(file);
}

async function open(file: string, doc: string, cursor: number): Promise<EditorView> {
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(cursor),
      extensions: [codeEditorBasicSetup, await languageFor(file)],
    }),
    parent: document.body,
  });
  return view;
}

/** 键入(走输入处理器,同真实键入)。 */
function type(v: EditorView, text: string): void {
  for (const ch of text) {
    const { from, to } = v.state.selection.main;
    const typed = () => v.state.update(v.state.replaceSelection(ch), { userEvent: 'input.type' });
    if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, typed))) v.dispatch(typed());
  }
}

function show(v: EditorView): string {
  const doc = v.state.doc.toString();
  const head = v.state.selection.main.head;
  return `${doc.slice(0, head)}|${doc.slice(head)}`;
}

describe('越过自动补上的右引号优先于其它判断(VSCode autoClosingOvertype)', () => {
  it.each([
    ['a.js', 'a("")', 'const o = {\n  \n}', 14, 'const o = {\n  a("")|\n}'],
    ['a.js', "a('')", 'const o = {\n  \n}', 14, "const o = {\n  a('')|\n}"],
    ['a.ts', 'get("")', 'const o = {\n  \n};', 14, 'const o = {\n  get("")|\n};'],
  ])('%s 对象字面量里键入 %s', async (file, keys, doc, cursor, want) => {
    const v = await open(file, doc, cursor);
    type(v, keys);
    expect(show(v)).toBe(want);
  });
});
