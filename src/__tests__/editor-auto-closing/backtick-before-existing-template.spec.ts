// @vitest-environment jsdom
// BDD: editor-auto-closing / JS / TS 里光标后正是文件里原有的模板字符串开头 `` ` `` 时键入反引号:补成一对(`` x = `|``abc`; ``)。
//   VSCode AutoClosingOpenCharTypeOperation.getAutoClosingPairClose:光标后字符在语言的 autoCloseBefore 里才闭合 ——
//   JS / TS language-configuration.json 的 autoCloseBefore 是 ";:.,=}])>` \n\t"(含反引号,见 vscode-language-config.ts
//   AUTO_CLOSE_BEFORE),光标前是代码(notIn string / comment 不成立)、插入中性字符后也不在字符串里 → 闭合;越过不成立(不是自动补上的)。
//   overtypeBeforeNodeStart(fe1dc5c8a)把「光标后是原有的同一引号且是字符串开头」一律改成普通输入,只考虑了 `"` / `'`
//  (不在任何 autoCloseBefore 里),反引号在 JS / TS 里也被拦成只插一个。fe1dc5c8a 之前此处补一对(与 VSCode 一致)。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(已含 editor-auto-closing/**)。(边界审计第 337 轮)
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

describe('JS / TS:光标后是原有模板字符串的开头反引号 → 键入反引号补一对(autoCloseBefore 含反引号)', () => {
  it.each([
    ['a.js', 'x = |`abc`;', 'x = `|``abc`;'],
    ['a.ts', 'x = |`abc`;', 'x = `|``abc`;'],
    ['a.js', 'f(|`abc`);', 'f(`|``abc`);'],
  ])('%s:%j 键入反引号 → %j', async (file, doc, want) => {
    const v = await open(file, doc);
    type(v, '`');
    expect(show(v)).toBe(want);
  });

  it('多光标:一个在原有模板字符串前、一个在行尾 → 两处都补一对', async () => {
    const v = await open('a.js', 'a = |`s`;\nb = |');
    type(v, '`');
    expect(show(v)).toBe('a = `|``s`;\nb = `|`');
  });
});
