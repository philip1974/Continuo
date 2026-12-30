// @vitest-environment jsdom
// BDD: editor-completion-keys / 关键字 / 内置名列表按光标处整个单词过滤:单词里的组合附加符(NFD 的 `cafe\u0301` = café)、emoji、
// 非 ASCII 标点(`·`)同样算单词字符,⌃Space 不以空前缀列出整表,回车不得 `cafébreak` / `x😀break`。
// VSCode 依据:JS 的 wordPattern 与 DEFAULT_WORD_REGEXP 只排除 ASCII 标点与空白,所有非 ASCII 字符都算单词;CompletionModel 按该单词过滤。
// 现状:单词按 charCategorizer(\p{Alphabetic} / \p{Number} / `_`)取,组合附加符 / emoji / `·` 不算 → 光标前没有单词,整表列出,
// 回车把 `break` 接在后面(第 314 轮之前的补丁 [\w$\xa1-\uffff] 不出现)。
// 需加入 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(@codemirror/autocomplete 构建期补丁)。(边界审计第 315 轮)
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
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

/** `|` 标光标;语言同 CodeEditor。⌃Space 后返回列出的标签。 */
async function suggest(fileName: string, marked: string): Promise<string[]> {
  useSettingsValuesStore.setState({ values: {} });
  const at = marked.indexOf('|');
  const desc = languageDescriptionFor(fileName);
  const lang = desc ? loadedLanguage(fileName, await desc.load()) : pickLanguage(fileName);
  const v = new EditorView({
    state: EditorState.create({
      doc: marked.replace('|', ''),
      selection: EditorSelection.cursor(at),
      extensions: [codeEditorBasicSetup, lang],
    }),
    parent: document.body,
  });
  view = v;
  ensureSyntaxTree(v.state, v.state.doc.length, 5000);
  startCompletion(v);
  await vi.waitFor(() => expect(completionStatus(v.state)).not.toBe('pending'));
  return currentCompletions(v.state).map((c) => c.label);
}

describe('组合附加符 / emoji / 非 ASCII 标点也是单词的一部分', () => {
  it('JS `cafe\\u0301` ⌃Space → 不列出 break', async () => {
    expect(await suggest('a.js', 'let x = 1;\ncafe\u0301|')).not.toContain('break');
  });

  it('JS `x😀` ⌃Space → 不列出 break', async () => {
    expect(await suggest('a.js', 'let x = 1;\nx\u{1F600}|')).not.toContain('break');
  });

  it('JS `foo·` ⌃Space → 不列出 break', async () => {
    expect(await suggest('a.js', 'let x = 1;\nfoo\u00b7|')).not.toContain('break');
  });

  it('Python `cafe\\u0301` ⌃Space → 不列出 print', async () => {
    expect(await suggest('a.py', 'x = 1\ncafe\u0301|')).not.toContain('print');
  });
});
