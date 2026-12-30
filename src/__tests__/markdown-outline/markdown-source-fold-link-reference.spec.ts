// @vitest-environment jsdom
// BDD: markdown-outline / 源码模式里跨多行的链接引用定义(`[a]:` 换行写网址、标题)不是折叠区域。
//   VSCode(vscode-markdown-languageservice folding.ts isFoldableToken)只折叠标题节、fence、列表项、表格、引用、多行 HTML 块与
//   `<!-- #region -->`;markdown-it 把链接引用定义收进 env.references,不产生 token,不会成为折叠区域。lang-markdown 给每个块都加折叠,
//   a7720fcf3 只去掉了 Paragraph / CodeBlock,LinkReference 仍可折叠(全部折叠时被单独折起、⌥⌘[ 折它而不是包住它的标题节)。(边界审计第 338 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, foldable } from '@codemirror/language';
import { pickLanguage } from '@/panels/Editor/CodeEditor';
import { markerAndIndentFolding } from '@/panels/Editor/codemirror-language-config';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

/** 可折叠的行号 → 折叠到的行号。 */
function foldMap(doc: string): Record<number, number> {
  const state = EditorState.create({ doc, extensions: [pickLanguage('a.md'), markerAndIndentFolding] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const out: Record<number, number> = {};
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const range = foldable(state, line.from, line.to);
    if (range) out[n] = state.doc.lineAt(range.to).number;
  }
  return out;
}

describe('源码模式 Markdown:多行链接引用定义不折叠', () => {
  it('[a]: 换行写网址与标题 → 只有标题节可折叠', () => {
    expect(foldMap(['# A', '[a]:', '  http://x', '  "t"', '', 'p', '# B', 'q'].join('\n'))).toEqual({ 1: 6, 7: 8 });
  });
});
