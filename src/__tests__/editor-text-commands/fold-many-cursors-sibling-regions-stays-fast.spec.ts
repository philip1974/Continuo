// @vitest-environment jsdom
// BDD: editor-text-commands / 折叠(editor.fold,⌥⌘[)在多光标时:光标交替落在一串兄弟小区域里和这些小区域之后(外层区域里),
// 耗时仍不随「光标数 × 光标到外层区域首行的行数」增长。
// 场景:1 万行 JSON 数组,每 4 行一组 `[1,` / `2],`(内层两行数组)+ 两个外层元素;1000 个光标,一半在内层数组第 2 行,
// 一半在紧随其后的外层元素行;按 ⌥⌘[。
// 期望:500 个内层数组 + 最外层数组各折一次(501 个折叠),一次命令 < 500ms CPU。VSCode 依据:setCollapseStateUp 对每个选区
// 起始行调 FoldingModel.getAllRegionsAtLine → FoldingRegions.findRange 二分查找,每个光标 O(log 区域数)。
// 现状:b8322cd2c 只接上「上一个光标」的结果;上一个光标的区域(内层数组)不延伸到本行时,从那个区域首行之上又逐行往上找到
// 外层数组首行,每个外层光标回走到文件头,1000 个光标约 3 秒(2 万行约 6 秒)。(边界审计第 348 轮)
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

describe('多光标折叠:光标在兄弟小区域之后也不卡', () => {
  it('1 万行 JSON、1000 个光标交替在内层数组与外层元素上 ⌥⌘[:折 501 个区域,< 500ms', { timeout: 60_000 }, () => {
    const groups = 2500;
    const doc = '[\n' + '  [1,\n   2],\n  3,\n  4,\n'.repeat(groups) + '  5\n]';
    const state = EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands(), pickLanguage('a.json')] });
    const cursors: number[] = [];
    for (let g = 0; g < groups && cursors.length < 1000; g += 5) {
      cursors.push(state.doc.line(3 + g * 4).from + 4); // `   2],` 的 2 之后(内层数组里)
      cursors.push(state.doc.line(4 + g * 4).from + 2); // `  3,`(只在最外层数组里)
    }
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
    expect(folds.length).toBe(501);
    expect(folds).toContainEqual({ from: 1, to: doc.length - 1 });
    expect(ms).toBeLessThan(500);
  });
});
