// @vitest-environment jsdom
// BDD: editor-language-config / Python / YAML 只按缩进(offSide)折叠:缩进构不成区域的行不再退回 lezer 语法树给出括号 / 字符串折叠。
// VSCode 依据:Python / YAML 无内置折叠提供者,走 indentRangeProvider.computeRanges(其下没有更深的行 → 无区域)。
// 现状:markerAndIndentFolding 在缩进给不出区域时返回 null,CodeMirror 的 foldable 接着按语法树(foldNodeProp)找,未缩进的列表 /
// 文档字符串 / YAML flow 序列可折叠;`return [` 行的括号折叠还与 `def f():` 的缩进折叠交叉。(边界审计第 297 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree, foldable } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';

/** 每个可折叠行:行号 → 区域末行号。 */
async function foldLines(file: string, doc: string): Promise<Record<number, number>> {
  await languageDescriptionFor(file)?.load();
  const state = EditorState.create({ doc, extensions: [codeEditorBasicSetup, pickLanguage(file)] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const out: Record<number, number> = {};
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const range = foldable(state, line.from, line.to);
    if (range) out[n] = state.doc.lineAt(range.to).number;
  }
  return out;
}

describe('Python / YAML 缩进构不成区域的行不可折叠', () => {
  it.each([
    ['a.py', 'x = [\n1,\n2,\n]\n', {}],
    ['a.py', '"""\ndoc\n"""\n', {}],
    // 只有 def 的缩进区域 1-2;`return [` 下面没有更深的行
    ['a.py', 'def f():\n    return [\n1]\n', { 1: 2 }],
    ['a.yaml', 'a: [\nb,\nc]\n', {}],
  ])('%s %j', async (file, doc, expected) => {
    expect(await foldLines(file, doc)).toEqual(expected);
  });
});
