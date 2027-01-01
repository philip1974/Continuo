// @vitest-environment jsdom
// BDD: markdown-outline / 源码模式里的 `$$` 公式块不是折叠区域,⌥⌘[ 在公式块里折起包住它的标题节。
//   VSCode(vscode-markdown-languageservice folding.ts isFoldableToken)只折叠标题节、fence、列表项、表格、引用、多行 HTML 块与
//   `<!-- #region -->`;markdown-math 的 math_block(未装时 `$$` 块是段落)都不在其中。a7720fcf3 / 2bda14342 已去掉段落、缩进代码块、
//   链接引用定义的折叠,公式块(MathBlock)仍单独可折叠(全部折叠时被单独折起)。(边界审计第 339 轮)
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

describe('源码模式 Markdown:公式块不折叠', () => {
  it('节里的多行 $$ 公式块 → 只有标题节可折叠', () => {
    expect(foldMap(['# A', '', '$$', 'x', 'y', '$$', '', 'p', '# B', 'q'].join('\n'))).toEqual({ 1: 8, 9: 10 });
  });
});
