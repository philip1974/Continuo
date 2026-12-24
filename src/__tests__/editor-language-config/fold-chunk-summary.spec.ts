// BDD: editor-language-config / 找得到块尾的大块始终可折叠:长扫描按段摘要缓存,不设预算(边界审计第 170 轮)
import { expect, it } from 'vitest';
import { EditorState, type Line, type Text } from '@codemirror/state';
import { foldable } from '@codemirror/language';
import { indentLevel, languageConfigExtension, markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';
import { vscodeLanguageConfig } from '../../panels/Editor/vscode-language-config';
import { allFoldableRanges } from '../../panels/Editor/codemirror-text-commands';

const ext = [markerAndIndentFolding, languageConfigExtension('python')];

it('6 万行的顶层类(超上限、不可折叠)被折叠栏问 11 次后,其中 3000 行的方法仍可折叠', () => {
  const method = `    def big(self):\n${'        x = 1\n'.repeat(3000)}`;
  const state = EditorState.create({ doc: `class Top:\n${method}${'    y = 2\n'.repeat(60000)}z = 1\n`, extensions: ext });
  const top = state.doc.line(1);
  const m = state.doc.line(2);
  expect(foldable(state, m.from, m.to)).not.toBeNull();
  for (let i = 0; i < 11; i++) expect(foldable(state, top.from, top.to)).toBeNull();
  expect(foldable(state, m.from, m.to)).not.toBeNull();
});

it('没有配对 #endregion 的 #region(其后 6 万行)被问 11 次后,3000 行的缩进块仍可折叠', () => {
  const method = `def big():\n${'    x = 1\n'.repeat(3000)}`;
  const state = EditorState.create({ doc: `#region oops\n${method}${'y = 2\n'.repeat(60000)}`, extensions: ext });
  const top = state.doc.line(1);
  const m = state.doc.line(2);
  expect(foldable(state, m.from, m.to)).not.toBeNull();
  for (let i = 0; i < 11; i++) foldable(state, top.from, top.to);
  expect(foldable(state, m.from, m.to)).not.toBeNull();
});

it('12 层嵌套的祖先各超 5 万行(9 万行的缩进数据):全部折叠应包含最内层 30 个各 3000 行的块', () => {
  let doc = '';
  for (let d = 0; d < 12; d++) doc += `${' '.repeat(d)}k${d}:\n`;
  for (let b = 0; b < 30; b++) doc += `${' '.repeat(12)}blk${b}:\n${`${' '.repeat(13)}v: 1\n`.repeat(3000)}`;
  const state = EditorState.create({ doc, extensions: ext });
  const starts = new Set(allFoldableRanges(state).map((r) => r.from));
  const missing: number[] = [];
  for (let b = 0; b < 30; b++) if (!starts.has(state.doc.line(13 + b * 3001).to)) missing.push(b);
  expect(missing).toEqual([]);
}, 60_000);

// 差分:逐行扫描的参考实现(无摘要)与现实现在「块长跨多段」的随机文档上逐行一致
function refMarker(doc: Text, line: Line, m: { start: RegExp; end: RegExp }): { from: number; to: number } | null {
  if (!m.start.test(line.text)) return null;
  let depth = 1;
  for (let n = line.number + 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    if (m.start.test(text)) depth++;
    else if (m.end.test(text) && --depth === 0) return { from: line.to, to: doc.line(n).to };
  }
  return null;
}
function refIndent(doc: Text, line: Line, tabSize: number, offSide: boolean): { from: number; to: number } | null {
  const indent = indentLevel(line.text, tabSize);
  if (indent < 0) return null;
  let lastDeeper = -1;
  let end = doc.lines;
  for (let n = line.number + 1; n <= doc.lines; n++) {
    const level = indentLevel(doc.line(n).text, tabSize);
    if (level < 0) continue;
    if (level <= indent) {
      end = n - 1;
      break;
    }
    lastDeeper = n;
  }
  if (lastDeeper < 0) return null;
  return { from: line.to, to: doc.line(offSide ? lastDeeper : end).to };
}

it('随机文档(块长 0–3500 行,含空行段 / 标记)上与逐行扫描的结果逐行一致', () => {
  let seed = 20261225;
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let cases = 0;
  const diffs: string[] = [];
  for (let d = 0; d < 24; d++) {
    const id = d % 2 === 0 ? 'python' : 'shellscript';
    const rules = vscodeLanguageConfig(id)?.folding ?? {};
    const lines: string[] = [];
    while (lines.length < 6000) {
      const depth = Math.floor(rnd() * 4);
      const r = rnd();
      lines.push(' '.repeat(depth) + (r < 0.2 ? '# region x' : r < 0.35 ? '# endregion' : `h${lines.length}:`));
      const body = rnd() < 0.5 ? Math.floor(rnd() * 20) : Math.floor(rnd() * 3500);
      const blankRun = rnd() < 0.3;
      for (let i = 0; i < body; i++) {
        const q = rnd();
        if (q < 0.002) lines.push(' '.repeat(depth + 1) + (rnd() < 0.5 ? '# region y' : '# endregion'));
        else lines.push(blankRun || q < 0.05 ? '' : ' '.repeat(depth + 1 + Math.floor(rnd() * 3)) + 'v');
      }
    }
    const state = EditorState.create({ doc: lines.join('\n'), extensions: [markerAndIndentFolding, languageConfigExtension(id)] });
    for (let ln = 1; ln <= state.doc.lines; ln++) {
      const text = state.doc.line(ln).text;
      if (!text.includes('h') && !text.includes('#') && rnd() > 0.02) continue;
      const line = state.doc.line(ln);
      const got = foldable(state, line.from, line.to);
      const want = (rules.markers ? refMarker(state.doc, line, rules.markers) : null) ?? refIndent(state.doc, line, state.tabSize, rules.offSide === true);
      cases++;
      const a = got ? `${got.from}-${got.to}` : 'null';
      const b = want ? `${want.from}-${want.to}` : 'null';
      if (a !== b && diffs.length < 5) diffs.push(`${id} doc ${d} line ${ln}: ${a} != ${b}`);
    }
  }
  expect(cases).toBeGreaterThan(1000);
  expect(diffs).toEqual([]);
}, 120_000);

it('标记块在被整段摘要覆盖的段里收尾(含嵌套一层):折到配对的那一行', () => {
  const body = (n: number): string => 'x = 1\n'.repeat(n);
  const doc = `# region a\n${body(1200)}# region b\n${body(100)}# endregion\n${body(196)}# endregion\n${body(3000)}`;
  const state = EditorState.create({ doc, extensions: ext });
  const first = state.doc.line(1);
  const got = foldable(state, first.from, first.to);
  expect(got && state.doc.lineAt(got.to).number).toBe(1500);
  const inner = state.doc.line(1202);
  const gotInner = foldable(state, inner.from, inner.to);
  expect(gotInner && state.doc.lineAt(gotInner.to).number).toBe(1303);
});
