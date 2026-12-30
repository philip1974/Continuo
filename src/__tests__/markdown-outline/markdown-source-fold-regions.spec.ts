// @vitest-environment jsdom
// BDD: markdown-outline / 源码模式的 Markdown 折叠区域与 VSCode 一致:多行段落、缩进代码块不是折叠区域。
// VSCode(vscode-markdown-languageservice folding.ts isFoldableToken)只折叠标题节、fence、列表项、表格、引用、多行 HTML 块与
// `<!-- #region -->`;paragraph / code_block 不折叠。所以 ⌥⌘[ 在节里的多行段落上折叠的是包住它的标题节,全部折叠也不把每个段落折起来。(边界审计第 337 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, foldable } from '@codemirror/language';
import { pickLanguage } from '@/panels/Editor/CodeEditor';
import { markerAndIndentFolding } from '@/panels/Editor/codemirror-language-config';
import { enclosingFoldRange } from '@/panels/Editor/codemirror-text-commands';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

function stateFor(doc: string): EditorState {
  const state = EditorState.create({ doc, extensions: [pickLanguage('a.md'), markerAndIndentFolding] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

/** 可折叠的行号 → 折叠到的行号。 */
function foldMap(state: EditorState): Record<number, number> {
  const out: Record<number, number> = {};
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const range = foldable(state, line.from, line.to);
    if (range) out[n] = state.doc.lineAt(range.to).number;
  }
  return out;
}

describe('源码模式 Markdown 的折叠区域(VSCode markdown 折叠提供程序)', () => {
  it('多行段落不是折叠区域,只有标题节可折叠', () => {
    const state = stateFor(['# A', 'line one', 'line two', '# B', 'body'].join('\n'));
    expect(foldMap(state)).toEqual({ 1: 3, 4: 5 });
  });

  it('缩进代码块不是折叠区域(fence 才是)', () => {
    const state = stateFor(['text', '', '    code 1', '    code 2', '', '```', 'x', '```'].join('\n'));
    expect(foldMap(state)).toEqual({ 6: 8 });
  });

  it('⌥⌘[ 光标在节里的多行段落上 → 折叠包住它的标题节', () => {
    const state = stateFor(['# A', 'line one', 'line two', '# B', 'body'].join('\n'));
    const range = enclosingFoldRange(state, state.doc.line(2).from + 2);
    expect(range && [state.doc.lineAt(range.from).number, state.doc.lineAt(range.to).number]).toEqual([1, 3]);
  });
});
