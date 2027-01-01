// @vitest-environment jsdom
// BDD: editor-language-config / .hbs / .handlebars 认成 handlebars 语言后,除注释符外的编辑配置仍按 VSCode
// extensions/handlebars/language-configuration.json:surroundingPairs 含 `<>`(选中文字键入 `<` → 包成 `<x>`,不是把选区换成 `<`);
// 引号的 autoCloseBefore 用 DEFAULT_AUTOCLOSE_BEFORE_LANGUAGE_DEFINED_QUOTES(光标后是 `'` 时键入 `"` 不补右引号);brackets 没有 `[]`
//(键入 `]` 不回缩)。此前 .hbs 走 html 配置时三者都对,只给 handlebars 补了注释符后这些都退回了缺省。(边界审计第 323 轮)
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

async function open(file: string, doc: string, selection: EditorSelection): Promise<EditorView> {
  view = new EditorView({
    state: EditorState.create({ doc, selection, extensions: [codeEditorBasicSetup, await languageFor(file)] }),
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

describe('handlebars 的包裹 / 引号闭合 / 右括号回缩按 VSCode handlebars 语言配置', () => {
  it.each(['a.hbs', 'a.handlebars'])('%s 选中文字键入 < 包成 <x>', async (file) => {
    const v = await open(file, 'x', EditorSelection.single(0, 1));
    type(v, '<');
    expect(v.state.doc.toString()).toBe('<x>');
  });

  it.each(['a.hbs', 'a.handlebars'])("%s 光标后是 ' 时键入 \" 不补右引号", async (file) => {
    const v = await open(file, "<p a='>", EditorSelection.single(5));
    type(v, '"');
    expect(v.state.doc.toString()).toBe('<p a="\'>');
  });

  it.each(['a.hbs', 'a.handlebars'])('%s 键入 ] 不回缩', async (file) => {
    const doc = '<p>\n  see [\n      ';
    const v = await open(file, doc, EditorSelection.single(doc.length));
    type(v, ']');
    expect(v.state.doc.toString()).toBe('<p>\n  see [\n      ]');
  });
});
