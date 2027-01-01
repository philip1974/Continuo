// @vitest-environment jsdom
// BDD: editor-completion-keys / ⌃Space 显式补全时,关键字 / 内置名列表按光标处整个单词过滤:单词里含 `$` 或非 ASCII 字母(`foo$`、
// `größ`、`变量`)时,不再把关键字当「空前缀」整表列出并按字母序排在真正匹配项前面 —— 否则回车接受把 `break` / `__annotations__`
// 接在单词后面(`foo$break`)。VSCode CompletionModel 按光标处单词(JS / Python 的 wordDefinition 含 `$` 与 Unicode 字母)过滤
// 全部建议:`foo$` 只剩 `foo$bar`,`größ` 没有匹配的关键字。(边界审计第 313 轮)
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { ensureSyntaxTree } from '@codemirror/language';
import { completionStatus, currentCompletions, startCompletion } from '@codemirror/autocomplete';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, loadedLanguage, pickLanguage } from '../../panels/Editor/CodeEditor';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
  useSettingsValuesStore.setState({ values: {} });
});

/** `|` 标光标;语言同 CodeEditor。 */
async function open(fileName: string, marked: string): Promise<EditorView> {
  useSettingsValuesStore.setState({ values: {} });
  const at = marked.indexOf('|');
  const desc = languageDescriptionFor(fileName);
  const lang = desc ? loadedLanguage(fileName, await desc.load()) : pickLanguage(fileName);
  view = new EditorView({
    state: EditorState.create({
      doc: marked.replace('|', ''),
      selection: EditorSelection.cursor(at),
      extensions: [codeEditorBasicSetup, lang],
    }),
    parent: document.body,
  });
  ensureSyntaxTree(view.state, view.state.doc.length, 5000);
  return view;
}

/** ⌃Space 后等补全查询结束(有结果则列表打开,无结果则关闭)。 */
async function triggerSuggest(v: EditorView): Promise<void> {
  startCompletion(v);
  await vi.waitFor(() => expect(completionStatus(v.state)).not.toBe('pending'));
}

const press = (v: EditorView, key: string): boolean =>
  runScopeHandlers(v, new KeyboardEvent('keydown', { key }), 'editor');

describe('显式补全按含 $ / 非 ASCII 字母的整个单词过滤关键字', () => {
  it('JS `foo$` ⌃Space → 只列 foo$bar,回车得 foo$bar(不是 foo$break)', async () => {
    const v = await open('a.js', 'let foo$bar = 2;\nfoo$|');
    await triggerSuggest(v);
    expect(currentCompletions(v.state).map((c) => c.label)).toEqual(['foo$bar']);
    press(v, 'Enter');
    expect(v.state.doc.toString()).toBe('let foo$bar = 2;\nfoo$bar');
  });

  it('TS `foo$` ⌃Space 回车 → foo$bar', async () => {
    const v = await open('a.ts', 'let foo$bar = 2;\nfoo$|');
    await triggerSuggest(v);
    press(v, 'Enter');
    expect(v.state.doc.toString()).toBe('let foo$bar = 2;\nfoo$bar');
  });

  it('JS `größ` ⌃Space → 不列 break 等关键字,回车不把关键字接在单词后', async () => {
    const v = await open('a.js', 'let größe = 1;\ngröß|');
    await triggerSuggest(v);
    expect(currentCompletions(v.state).map((c) => c.label)).not.toContain('break');
    press(v, 'Enter');
    expect(v.state.doc.toString()).not.toContain('größbreak');
  });

  it('Python `变量` ⌃Space → 不列 __annotations__ 等内置名,回车不把它接在单词后', async () => {
    const v = await open('a.py', '变量名 = 1\n变量|');
    await triggerSuggest(v);
    expect(currentCompletions(v.state).map((c) => c.label)).not.toContain('__annotations__');
    press(v, 'Enter');
    expect(v.state.doc.toString()).not.toContain('变量__annotations__');
  });
});
