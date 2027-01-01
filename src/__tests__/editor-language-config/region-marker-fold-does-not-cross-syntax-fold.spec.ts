// @vitest-environment jsdom
// BDD: editor-language-config / JS / JSON 文件里 `// region` … `// endregion` 标记对与括号块(语法树折叠)交叉:标记起点在函数体里、
// 终点在函数体之后(或反过来)。期望:编辑器给出的可折叠区域两两要么嵌套要么不相交 —— 交叉的那个不再可折叠,不会同时折起两个交叉的
// 区间。VSCode:syntaxRangeProvider sanitizeAndMerge 按起点排序,起点落在栈顶区域内、终点越过栈顶终点的区域直接丢弃。(边界审计第 298 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, foldable } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';

function foldableRegions(state: EditorState): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  for (let i = 1; i <= state.doc.lines; i++) {
    const line = state.doc.line(i);
    const r = foldable(state, line.from, line.to);
    if (r) out.push(r);
  }
  return out;
}

function crossings(regions: Array<{ from: number; to: number }>): string[] {
  const out: string[] = [];
  for (const a of regions) {
    for (const b of regions) if (a.from < b.from && b.from < a.to && a.to < b.to) out.push(`${a.from}-${a.to} × ${b.from}-${b.to}`);
  }
  return out;
}

describe('editor-language-config / 标记折叠与语法树折叠交叉', () => {
  it.each([
    ['a.js', 'function f() {\n  // region r\n  a();\n}\nb();\n// endregion\n'],
    ['a.json', '{\n  // region\n  "a": 1\n}\n// endregion\n'],
  ])('%s:可折叠区域不交叉', async (file, doc) => {
    await languageDescriptionFor(file)?.load();
    const state = EditorState.create({ doc, extensions: [codeEditorBasicSetup, pickLanguage(file)] });
    ensureSyntaxTree(state, state.doc.length, 5000);
    expect(crossings(foldableRegions(state))).toEqual([]);
  });
});
