// @vitest-environment jsdom
// BDD: markdown-outline 第 1 条 —— 源码模式(CodeMirror)的 Markdown 块结构与大纲同一套补丁(markdown-fragment
// SOURCE_EXTENSIONS):标题折叠、标题高亮与大纲 / 编辑 / 预览一致;表格仍不加高亮。见同目录 README。
import { describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, foldable } from '@codemirror/language';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { pickLanguage } from '@/panels/Editor/CodeEditor';
import { markerAndIndentFolding } from '@/panels/Editor/codemirror-language-config';
import { markdownHeadings } from '@/panels/Editor/markdown-fragment';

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

/** 高亮成标题的行号(去重)。 */
function headingStyledLines(state: EditorState): number[] {
  const lines = new Set<number>();
  highlightTree(ensureSyntaxTree(state, state.doc.length, 5000)!, classHighlighter, (from, _to, cls) => {
    if (cls.split(' ').includes('tok-heading')) lines.add(state.doc.lineAt(from).number);
  });
  return [...lines].sort((a, b) => a - b);
}

describe('源码模式的标题折叠 / 高亮与大纲一致', () => {
  it('表格后接 `---`:表头行只有表格自身的折叠(到表格末行,同 VSCode table 折叠),没有「标题节」折叠;不高亮成标题', () => {
    const doc = ['| a |', '|---|', '| 1 |', '---', 'text', '# B', 'body'].join('\n');
    const state = stateFor(doc);
    expect(foldMap(state)).toEqual({ 1: 3, 6: 7 });
    expect(headingStyledLines(state)).toEqual([6]);
    expect(markdownHeadings(doc).map((h) => h.line)).toEqual([6]);
  });

  // 公式块本身也不折叠(边界审计第 339 轮按 VSCode isFoldableToken;此前同段落可折叠)
  it('`$$` 公式块里的 `# x` 不是标题:没有折叠、不高亮成标题(公式块本身也不折叠)', () => {
    const doc = ['$$', '# x', '$$', 'body', '', '## y', 'z'].join('\n');
    const state = stateFor(doc);
    expect(foldMap(state)).toEqual({ 6: 7 });
    expect(headingStyledLines(state)).toEqual([6]);
    expect(markdownHeadings(doc).map((h) => h.line)).toEqual([6]);
  });

  it('表格后接缩进 ≥ 4 的行 / `===`:与大纲同一结构(缩进行结束表格,`===` 是表格行)', () => {
    const doc = ['| a |', '|---|', '    ---', 'x', '---', '', '| b |', '|---|', '===', '| 3 | 4 |', '---', 'tail'].join('\n');
    const state = stateFor(doc);
    expect(markdownHeadings(doc).map((h) => h.line)).toEqual([4]);
    expect(headingStyledLines(state)).toEqual([4, 5]);
    expect(foldMap(state)).toEqual({ 1: 2, 4: 12, 7: 10 });
  });

  it('段落中间起表格(GFM 表格可打断段落)后接 `---`:同样不是标题', () => {
    const doc = ['para', '| a |', '|---|', '---', 'after'].join('\n');
    const state = stateFor(doc);
    expect(headingStyledLines(state)).toEqual([]);
    expect(markdownHeadings(doc)).toEqual([]);
  });

  // 第 348 轮 B:GFM 脚注定义是容器块(micromark gfm-footnote,编辑 / 预览同)
  it('脚注定义:`[^1]: x` 后接 `---` 不高亮成标题;定义里(同行 / 缩进续行)的 `# x` 高亮成标题;标签按链接定义标签着色', () => {
    const doc = ['# A', '[^1]: note', '---', '[^2]: # N', '    ## M', 'body'].join('\n');
    const state = stateFor(doc);
    expect(headingStyledLines(state)).toEqual([1, 4, 5]);
    expect(markdownHeadings(doc).map((h) => h.line)).toEqual([1, 4, 5]);
    const styled: string[] = [];
    highlightTree(ensureSyntaxTree(state, state.doc.length, 5000)!, classHighlighter, (from, to, cls) => {
      styled.push(`${state.sliceDoc(from, to)}:${cls}`);
    });
    expect(styled).toEqual(expect.arrayContaining(['[^1]::tok-labelName', '[^2]::tok-labelName']));
  });

  it('表格本身不加高亮(表头不按标题、`|` 不着色,与此前及 VSCode 内置 Markdown 一致);单元格里的强调 / 行内代码照常', () => {
    const doc = ['| **h** | `c` |', '|---|---|', '| *e* | x |'].join('\n');
    const state = stateFor(doc);
    const styled: string[] = [];
    highlightTree(ensureSyntaxTree(state, state.doc.length, 5000)!, classHighlighter, (from, to, cls) => {
      styled.push(`${state.sliceDoc(from, to)}:${cls}`);
    });
    expect(styled.some((s) => s.includes('tok-heading'))).toBe(false);
    expect(styled.some((s) => s.startsWith('|'))).toBe(false);
    expect(styled).toEqual(expect.arrayContaining(['h:tok-strong', '`:tok-meta', 'e:tok-emphasis']));
  });
});
