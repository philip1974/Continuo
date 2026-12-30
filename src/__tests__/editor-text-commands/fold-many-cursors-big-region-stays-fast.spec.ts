// @vitest-environment jsdom
// BDD: editor-text-commands / 折叠(editor.fold,⌥⌘[)在多光标时找包住每个光标的最内层区域,耗时不随「光标数 × 光标到区域首行的行数」增长。
// 场景:1 万行的 JSON 数组(每行一个单行对象,只有最外层 `[` 可折叠),⇧⌘L 等加出 1000 个(多光标上限)分布全文的光标,按 ⌥⌘[。
// 期望:折叠最外层数组(各光标同一区域,只折一次),一次命令 < 500ms CPU。VSCode 依据:setCollapseStateUp 对每个选区起始行
// 调 FoldingModel.getAllRegionsAtLine → FoldingRegions.findRange 二分查找,每个光标 O(log 区域数)。
// 现状:enclosingFoldRange 对每个光标从所在行逐行往上调 foldable(),直到找到延伸过来的区域,1000 个光标 × 平均 5000 行,约 5 秒(2 万行约 11 秒)。(边界审计第 347 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldedRanges, forceParsing } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, foldEnclosing } from '../../panels/Editor/codemirror-text-commands';
import { pickLanguage } from '../../panels/Editor/CodeEditor';
import { cpuMs } from '../_helpers/cpu-time';

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

describe('多光标折叠在大区域里也不卡', () => {
  it('1 万行 JSON 数组、1000 个光标 ⌥⌘[:折叠最外层数组,< 500ms', { timeout: 60_000 }, () => {
    const lines = 10_000;
    const doc = '[\n' + '  {"id": 1},\n'.repeat(lines) + '  {"id": 2}\n]';
    const cursors: number[] = [];
    // 第 2 行起每行 13 个字符;光标放在 `id` 上,均匀分布全文
    for (let i = 0; i < 1000; i++) cursors.push(2 + Math.floor((i * lines) / 1000) * 13 + 4);
    const state = EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands(), pickLanguage('a.json')] });
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: state.update({ selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))) }).state,
    });
    views.push(view);
    forceParsing(view, doc.length, 20_000);
    expect(view.state.selection.ranges.length).toBe(1000);
    let ok = false;
    const ms = cpuMs(() => {
      ok = foldEnclosing(view);
    });
    expect(ok).toBe(true);
    const folds: { from: number; to: number }[] = [];
    foldedRanges(view.state).between(0, doc.length, (from, to) => void folds.push({ from, to }));
    expect(folds).toEqual([{ from: 1, to: doc.length - 1 }]);
    expect(ms).toBeLessThan(500);
  });
});
