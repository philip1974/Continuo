// @vitest-environment jsdom
// BDD: editor-text-commands / 折叠之外的改动使折叠首行不再是可折叠区域 → 展开(同「编辑后折叠首行失效即展开」)。
// 场景:两段相邻块注释,折叠第二段(第 3 行 `/* c`);把第一段的 `*/` 删掉一个 `*`:第一段注释一直延伸到第二段的 `*/`,
// 第 3 行已在注释中间、不再开始可折叠区域,第 4 行不该还藏在占位符后。
// VSCode 依据:FoldingModel.update 每次内容改动后整篇重算区域(RangesCollector / sanitizeAndMerge),起始行上没有对应区域的
// 折叠状态丢弃,与改动位置无关。现状:dropStaleFoldsFilter 只核对起点行或内容与改动行相交的折叠,改动在折叠之前时折叠留在
// 已不可折叠的第 3 行上。(边界审计第 311 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldable, foldedRanges, forceParsing } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, foldEnclosing } from '@/panels/Editor/codemirror-text-commands';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const SRC = ['/* a', '   b */', '/* c', '   d */', 'e();'].join('\n');

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

describe('折叠之外的改动使折叠首行失效 → 展开', () => {
  it('折叠第二段块注释后删掉第一段 `*/` 的 `*` → 折叠去掉', () => {
    const doc = EditorState.create({ doc: SRC }).doc;
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: EditorState.create({
        doc: SRC,
        selection: EditorSelection.cursor(doc.line(3).to),
        extensions: [codeEditorBasicSetup, codeEditorTextCommands(), javascript()],
      }),
    });
    views.push(view);
    forceParsing(view, view.state.doc.length, 5000);
    expect(foldEnclosing(view)).toBe(true);
    expect(foldedRanges(view.state).size).toBe(1);

    // 光标放到文末(不在折叠里),删掉第 2 行 `*/` 的 `*`
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.length) });
    const star = view.state.doc.line(2).to - 2;
    view.dispatch({ changes: { from: star, to: star + 1 }, userEvent: 'delete.forward' });
    forceParsing(view, view.state.doc.length, 5000);

    const line3 = view.state.doc.line(3);
    expect(foldable(view.state, line3.from, line3.to)).toBeNull();
    expect(foldedRanges(view.state).size).toBe(0);
  });
});
