// @vitest-environment jsdom
// BDD: editor-language-config / 注释符按 VSCode 语言配置(extensions/<lang>/language-configuration.json 的 comments):
//   语言表的语法包没有给注释符(或给的是宿主 HTML 的)时补上 VSCode 的,⌘/ / ⇧⌥A 不再无反应或写成别的语言的注释。
//   .vbs → vb `'`;.pug / .jade → jade `//-`;.hbs / .handlebars → handlebars 块注释 `{{!-- --}}`(无行注释,⌘/ 按行加块注释);
//   .diff / .patch → diff `#`;.jsonld → json `//`;.dtd → xml `<!-- -->`;.coffee 的 ⇧⌥A → coffeescript 块注释 `### ###`。(边界审计第 322 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { ensureSyntaxTree, indentUnit } from '@codemirror/language';
import { EditorView, type Command } from '@codemirror/view';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';
import { firstLineOf } from '../../panels/Editor/vscode-language-config';
import { toggleBlockCommentAtCursor, toggleLineComment } from '../../panels/Editor/codemirror-comment-commands';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

async function runIn(file: string, doc: string, selection: EditorSelection, cmd: Command): Promise<string> {
  const firstLine = firstLineOf(doc);
  await languageDescriptionFor(file, firstLine)?.load();
  const state = EditorState.create({ doc, selection, extensions: [pickLanguage(file, undefined, firstLine), indentUnit.of('  ')] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const view = new EditorView({ state, parent: document.body });
  views.push(view);
  cmd(view);
  return view.state.doc.toString();
}

describe('VSCode 语言配置里的注释符', () => {
  it.each([
    ['a.vbs', 'x = 1', "' x = 1"],
    ['a.pug', 'div', '//- div'],
    ['a.jade', 'div', '//- div'],
    ['a.hbs', '<p>', '{{!-- <p> --}}'],
    ['a.handlebars', '<p>', '{{!-- <p> --}}'],
    ['a.diff', '+a', '# +a'],
    ['a.patch', '+a', '# +a'],
    ['a.jsonld', '{}', '// {}'],
    ['a.dtd', '<!ELEMENT a>', '<!-- <!ELEMENT a> -->'],
  ])('%s ⌘/', async (file, doc, expected) => {
    expect(await runIn(file, doc, EditorSelection.single(doc.length), toggleLineComment)).toBe(expected);
  });

  it('.coffee ⇧⌥A 用 ### ###', async () => {
    expect(await runIn('a.coffee', 'a', EditorSelection.single(0, 1), toggleBlockCommentAtCursor)).toBe('### a ###');
  });
});
