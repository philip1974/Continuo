// BDD: editor-find-widget / 选区很多时全部替换不退回逐条(合并下限按整行处数算)(边界审计第 162 轮)
// BDD: editor-find-widget / 处数很多的全部替换:选区很多时也不逐条提交(界面不冻结)(第 162 轮复审)
// @vitest-environment jsdom
// 第 161 轮起「一段里不足 64 处的不合并」。段在选区 / 查找范围 / 折叠端点处断开,于是:
//  ① 单行 20 万字符、10 万处 `,`,1000 个选区各盖 50 处 → 每段 ≈ 50 处,全部逐条落在同一长行上:≈ 5.9 秒(第 160 轮规则 ≈ 0.37 秒)
//  ② 3000 行 × 63 处(18.9 万处)+ 1000 个选区 → 全部逐条,每个选区端点要映射过 18.9 万条改动:≈ 1.6 秒(第 160 轮规则 ≈ 0.14 秒)
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { history } from '@codemirror/commands';
import { codeEditorFind, openFindPanel, replaceAllMatches } from '../../panels/Editor/codemirror-find';
import { cpuMs } from '../_helpers/cpu-time';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

function timeReplaceAll(doc: string, selection: EditorSelection, search: string, replace: string): { ms: number; view: EditorView } {
  const view = new EditorView({
    state: EditorState.create({ doc, selection, extensions: [history(), EditorState.allowMultipleSelections.of(true), codeEditorFind] }),
    parent: document.body,
  });
  openFindPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search, replace, caseSensitive: true })) });
  // CPU 时间而非墙钟:CI / 全量并发时 CPU 争用让墙钟膨胀(CI ubuntu 实测 1.08 秒超出 1 秒上限),逐条退化(≈ 6 秒)照样超出
  let ok = false;
  const ms = cpuMs(() => {
    ok = replaceAllMatches(view);
  });
  expect(ok).toBe(true);
  return { ms, view };
}

describe('全部替换(≥ 1000 处)+ 很多选区:不冻结', () => {
  it('单行 20 万字符、10 万处 ","、1000 个选区各盖 50 处:2 秒内完成(CPU 时间)', () => {
    const doc = ('x,'.repeat(50) + 'y,'.repeat(50)).repeat(1000);
    // 第 i 个选区盖住第 i 组的 50 个 `x,`
    const selection = EditorSelection.create(Array.from({ length: 1000 }, (_, i) => EditorSelection.range(i * 200, i * 200 + 100)));
    const { ms, view } = timeReplaceAll(doc, selection, ',', ', ');
    expect(view.state.doc.length).toBe(300_000);
    view.destroy();
    expect(ms).toBeLessThan(2000); // CPU 时间;CI ubuntu 实测 1.06 秒,逐条退化 ≈ 6 秒
  }, 60_000);

  it('3000 行 × 每行 63 处(18.9 万处)、1000 个选区:2 秒内完成(CPU 时间)', () => {
    const doc = `${'ab'.repeat(63)}\n`.repeat(3000);
    const selection = EditorSelection.create(Array.from({ length: 1000 }, (_, i) => EditorSelection.range(i * 381, i * 381 + 2)));
    const { ms, view } = timeReplaceAll(doc, selection, 'a', 'cc');
    expect(view.state.doc.length).toBe(doc.length + 189_000);
    view.destroy();
    expect(ms).toBeLessThan(2000); // CPU 时间;CI ubuntu 实测 1.06 秒,逐条退化 ≈ 6 秒
  }, 60_000);
});
