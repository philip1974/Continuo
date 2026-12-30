// @vitest-environment jsdom
// BDD: editor-text-commands / 折叠(editor.fold,⌥⌘[)在大文件末尾的几十个光标上,耗时与光标附近的行数同阶,不随「光标之上的整个文件」增长。
// 场景:60 万行按缩进分块的纯文本(日志 / 缩进输出,64 MiB 读取上限内可打开),在最后 40 行上 ⌥ 拖拽列选出 40 个光标
//(超过 32 个),按 ⌥⌘[。
// 期望:折叠末尾那几个块(与逐个光标各自找到的最内层区域相同),一次命令 < 150ms CPU(32 个光标时约 3ms)。VSCode 依据:
// setCollapseStateUp 对每个选区起始行调 FoldingModel.getAllRegionsAtLine → FoldingRegions.findRange 二分查找,每个光标 O(log 区域数),
// 不读光标之上的整个文件。
// 现状:175bcf76d 光标超过 32 个时 enclosingFoldRangesSweep 从第 1 行起逐行调 foldable 扫到最后一个光标所在行,
// 光标都在文件末尾也要读完 60 万行,约 0.7 秒(改动前接上上一个光标的结果往上找,约 3ms)。(边界审计第 349 轮)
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

describe('大文件末尾的多光标折叠不从文件头读起', () => {
  it('60 万行缩进文本、最后 40 行各一个光标 ⌥⌘[:折末尾的块,< 150ms', { timeout: 60_000 }, () => {
    const doc = 'head\n  body\n    deeper\n  back\n'.repeat(150_000) + 'end';
    const state = EditorState.create({ doc, extensions: [codeEditorBasicSetup, codeEditorTextCommands(), pickLanguage('a.txt')] });
    const cursors: number[] = [];
    for (let n = state.doc.lines - 40; n < state.doc.lines; n++) cursors.push(state.doc.line(n).from + 2);
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: state.update({ selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))) }).state,
    });
    views.push(view);
    expect(view.state.selection.ranges.length).toBe(40);
    const want: string[] = [];
    for (const c of cursors) {
      const r = enclosingFoldRange(view.state, c);
      if (r && !want.includes(`${r.from}:${r.to}`)) want.push(`${r.from}:${r.to}`);
    }
    const ms = cpuMs(() => void foldEnclosing(view));
    const got: string[] = [];
    foldedRanges(view.state).between(0, doc.length, (from, to) => void got.push(`${from}:${to}`));
    expect(got.sort()).toEqual(want.sort());
    expect(ms).toBeLessThan(150);
  });
});
