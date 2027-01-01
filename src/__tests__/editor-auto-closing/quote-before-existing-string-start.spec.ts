// @vitest-environment jsdom
// BDD: editor-auto-closing / 光标后正是文件里原有的同一个引号(某个字符串的开头,不是自动补上的)时键入该引号:只插入一个,不再补一对。
//   VSCode AutoClosingOpenCharTypeOperation.getAutoClosingPairClose:光标后字符须在 autoCloseBefore 里(引号的语言默认集合
//   `;:.,=}])> \n\t` 不含引号)或是右括号才闭合 → `"` 后不闭合,越过也不成立(不是自动补上的)→ 普通输入。
//   现状:quoteContextInput 遇「光标后是同一引号」交给 closeBrackets,其 handleSame 走 nodeStart 分支补一对 → `a = "|""s";`。
//   多光标时同一原因还会让其它光标绕过 notIn / autoCloseBefore 一起补一对(`f("|(x)"|'t'` 键入 `'` 两处都补成 `''`)。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(已含 editor-auto-closing/**)。(边界审计第 336 轮)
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

/** `|` 标光标(可多个)。 */
async function open(file: string, marked: string): Promise<EditorView> {
  const heads: number[] = [];
  let doc = '';
  for (const ch of marked) {
    if (ch === '|') heads.push(doc.length);
    else doc += ch;
  }
  view?.destroy();
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(heads.map((h) => EditorSelection.cursor(h))),
      extensions: [codeEditorBasicSetup, await languageFor(file), EditorState.allowMultipleSelections.of(true)],
    }),
    parent: document.body,
  });
  return view;
}

/** 键入(走输入处理器,同真实键入)。 */
function type(v: EditorView, ch: string): void {
  const { from, to } = v.state.selection.main;
  const typed = () => v.state.update(v.state.replaceSelection(ch), { userEvent: 'input.type' });
  if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, typed))) v.dispatch(typed());
}

function show(v: EditorView): string {
  let out = v.state.doc.toString();
  for (const r of [...v.state.selection.ranges].sort((a, b) => b.head - a.head)) out = `${out.slice(0, r.head)}|${out.slice(r.head)}`;
  return out;
}

describe('光标后是文件里原有的同一个引号:按普通输入', () => {
  it.each([
    ['a.js', 'a = |"s";', '"', 'a = "|"s";'],
    ['a.js', "a = |'s';", "'", "a = '|'s';"],
    ['a.py', 'a = |"s"', '"', 'a = "|"s"'],
  ])('%s:%j 键入 %j → %j', async (file, doc, ch, want) => {
    const v = await open(file, doc);
    type(v, ch);
    expect(show(v)).toBe(want);
  });

  it('多光标:一个光标在原有引号前、一个在字符串里 → 都只插一个', async () => {
    const v = await open('a.js', `f("|(x)"|'t'`);
    type(v, "'");
    expect(show(v)).toBe(`f("'|(x)"'|'t'`);
  });
});
