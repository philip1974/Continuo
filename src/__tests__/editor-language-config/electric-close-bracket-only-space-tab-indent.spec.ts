// @vitest-environment jsdom
// BDD: editor-language-config / 键入右括号回缩(VSCode electric character)的缩进只认空格与 tab:行首的全角空格 / NBSP 是内容。
//   VSCode InterceptorElectricCharOperation:新缩进 = strings.getLeadingWhitespace(左括号所在行)(只取空格 / tab),本行保留
//   首个非空格 / tab 字符起到光标的文字(getLineFirstNonWhitespaceColumn)。此前按 JS `\s`:左括号行以全角空格开头 → 右括号前补一个
//   ASCII 空格;右括号前的全角空格被当缩进删掉(改掉用户文字)。同目录 editor-indentation README「回车的缩进只认空格与 tab」同一口径。(边界审计第 304 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ensureSyntaxTree, indentUnit } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';
import { firstLineOf } from '../../panels/Editor/vscode-language-config';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

/** `|` 处键入 ch(走输入处理器,同真实键入)后的文档。 */
async function typeAt(file: string, marked: string, ch: string): Promise<string> {
  const at = marked.indexOf('|');
  const doc = marked.slice(0, at) + marked.slice(at + 1);
  const firstLine = firstLineOf(doc);
  await languageDescriptionFor(file, firstLine)?.load();
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(at),
    extensions: [pickLanguage(file, undefined, firstLine), indentUnit.of('  '), codeEditorBasicSetup],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const view = new EditorView({ state, parent: document.body });
  const typed = () => view.state.update(view.state.replaceSelection(ch), { userEvent: 'input.type' });
  if (!view.state.facet(EditorView.inputHandler).some((h) => h(view, at, at, ch, typed))) view.dispatch(typed());
  const out = view.state.doc.toString();
  view.destroy();
  return out;
}

describe('键入右括号回缩:全角空格 / NBSP 不当缩进', () => {
  it('左括号所在行以全角空格 / NBSP 开头:右括号回到行首(该行空格 / tab 缩进为空),不补 ASCII 空格', async () => {
    expect(await typeAt('a.sh', '\u3000f() {\n  echo\n  |', '}')).toBe('\u3000f() {\n  echo\n}');
    expect(await typeAt('a.c', '\u00a0f(\n  a\n  |', ')')).toBe('\u00a0f(\n  a\n)');
  });

  it('右括号前的全角空格保留:只换掉它前面的空格 / tab 缩进', async () => {
    expect(await typeAt('a.sh', 'f() {\n  echo\n  \u3000|', '}')).toBe('f() {\n  echo\n\u3000}');
  });
});
