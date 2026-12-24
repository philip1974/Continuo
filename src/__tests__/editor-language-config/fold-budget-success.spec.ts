// BDD: editor-language-config / 找得到块尾的大块始终可折叠(长扫描预算只计失败的扫描)(边界审计第 169 轮)
import { expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { foldable } from '@codemirror/language';
import { languageConfigExtension, markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';
import { allFoldableRanges } from '../../panels/Editor/codemirror-text-commands';

const ext = [markerAndIndentFolding, languageConfigExtension('python')];
function classes(n: number): string {
  let cls = '';
  for (let j = 0; j < 300; j++) cls += `    def m${j}(self):\n${'        x = 1\n'.repeat(9)}`;
  let out = '';
  for (let i = 0; i < n; i++) out += `class C${i}:\n${cls}`;
  return out;
}

it('一个 3000 行的类:折叠栏随视口变化反复问首行(不编辑),第 200 次仍可折叠', () => {
  const state = EditorState.create({ doc: `${classes(1)}x = 1\n`, extensions: ext });
  const line = state.doc.line(1);
  for (let i = 0; i < 199; i++) foldable(state, line.from, line.to);
  expect(foldable(state, line.from, line.to)).not.toBeNull();
});

it('200 个各 3000 行的类:全部折叠用的 allFoldableRanges 应包含每个类(现在第 168 个起缺)', () => {
  const state = EditorState.create({ doc: classes(200), extensions: ext });
  const starts = new Set(allFoldableRanges(state).map((r) => r.from));
  const missing: number[] = [];
  for (let c = 0; c < 200; c++) if (!starts.has(state.doc.line(c * 3001 + 1).to)) missing.push(c);
  expect(missing).toEqual([]);
}, 60_000);
