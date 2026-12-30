// @vitest-environment jsdom
// BDD: editor-text-commands / 折叠(editor.fold,⌥⌘[)在 32 个光标(不超过「设预算」门槛)时,耗时也与扫过的行数同阶,不随「光标数 × 光标之上的整个文件」增长。
// 场景:20 万行纯文本,末尾 16 个按缩进的小块(`blk` / `  a` / `w`),每块的 `a` 行与 `w` 行各一个光标,共 32 个,按 ⌥⌘[。
// 期望:折叠 16 个 `blk` 块(与逐个光标各自找到的最内层区域相同),一次命令 < 500ms CPU(33 个光标时约 120ms)。VSCode 依据:
// setCollapseStateUp 对每个选区起始行调 FoldingModel.getAllRegionsAtLine → FoldingRegions.findRange 二分查找,每个光标 O(log 区域数)。
// 现状:光标不超过 32 个时 enclosingFoldRange 不设预算,`w` 行的光标接上上一个光标(`a` 行,结果是 `blk` 块、不延伸到 `w`)后
// 仍要越过前面所有兄弟块和 20 万行往上找,16 个这样的光标约 1.7 秒;33 个光标有预算、改为自上而下扫一遍,约 0.12 秒。(边界审计第 350 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldedRanges } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, enclosingFoldRange, foldEnclosing } from '../../panels/Editor/codemirror-text-commands';
import { pickLanguage } from '../../panels/Editor/CodeEditor';
import { cpuMs } from '../_helpers/cpu-time';

// jsdom 没有 Range.getClientRects:大文档下 CodeMirror 量文字尺寸会调它(视图挂在 document 上,IntersectionObserver 回调里触发)
(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

describe('32 个光标在兄弟块之间交替的折叠不重复回走整个文件', () => {
  it('20 万行文本、末尾 16 个小块的块内行与块后行各一个光标 ⌥⌘[:折 16 个块,< 500ms', { timeout: 60_000 }, () => {
    const doc = 'y\n'.repeat(200_000) + 'blk\n  a\nw\n'.repeat(16) + 'end';
    const state = EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands(), pickLanguage('a.txt')] });
    const first = state.doc.lines - 48;
    const cursors: number[] = [];
    for (let k = 0; k < 16; k++) {
      cursors.push(state.doc.line(first + 3 * k + 1).from + 2); // `  a` 行
      cursors.push(state.doc.line(first + 3 * k + 2).from); // `w` 行
    }
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: state.update({ selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))) }).state,
    });
    views.push(view);
    expect(view.state.selection.ranges.length).toBe(32);
    const want: string[] = [];
    for (const c of cursors) {
      const r = enclosingFoldRange(view.state, c);
      if (r && !want.includes(`${r.from}:${r.to}`)) want.push(`${r.from}:${r.to}`);
    }
    expect(want).toHaveLength(16);
    const ms = cpuMs(() => void foldEnclosing(view));
    const got: string[] = [];
    foldedRanges(view.state).between(0, doc.length, (from, to) => void got.push(`${from}:${to}`));
    expect(got.sort()).toEqual(want.sort());
    expect(ms).toBeLessThan(500);
  });
});
