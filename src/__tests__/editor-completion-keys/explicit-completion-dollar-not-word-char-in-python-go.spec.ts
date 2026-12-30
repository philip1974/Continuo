// @vitest-environment jsdom
// BDD: editor-completion-keys / 关键字 / 内置名列表按光标处单词过滤时,`$` 只在 JS / TS 里算单词字符;Python / Go 里 `$` 是分隔符,
// `$pri` ⌃Space 仍按 `pri` 过滤、列出 print(Go `$ret` → return)。VSCode 依据:Python / Go 的 language-configuration 没有 wordPattern,
// 用 DEFAULT_WORD_REGEXP(排除 `$`),光标处单词是 `pri`;只有 JS / TS 的 wordPattern 把 `$` 算进单词。
// 现状:completeFromList 的单词字符对所有语言都补上了 `$`,前缀成了 `$pri`,没有任何内置名匹配,列表为空。
// 需加入 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(@codemirror/autocomplete 构建期补丁)。(边界审计第 314 轮)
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

describe('`$` 不是 Python / Go 的单词字符', () => {
  it('Python `$pri` ⌃Space → 列出 print', async () => {
    expect(await suggest('a.py', 'x = 1\n$pri|')).toContain('print');
  });

  it('Go `$ret` ⌃Space → 列出 return', async () => {
    expect(await suggest('a.go', 'package main\nfunc main() {\n\t$ret|\n}')).toContain('return');
  });
});
