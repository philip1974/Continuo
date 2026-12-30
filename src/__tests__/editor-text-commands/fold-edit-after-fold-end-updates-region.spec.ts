// @vitest-environment jsdom
// BDD: editor-text-commands / 折叠终点后一行的改动让折叠区域变了 → 折叠随之更新(展开或换成新区间),不留与首行区域不符的折叠。
// 场景:Markdown `## A` 节折叠(只藏 `a`),把下一行 `# B` 的 `# ` 删掉:`B`、`b` 并入 A 节,A 的区域变长。
// 期望:折叠不再停在旧终点(VSCode 依据:FoldingModel.update 每次改动后重算区域,sanitizeAndMerge 里终点变了的折叠不再折着)。
// 现状:dropStaleFoldsFilter 从第一处改动所在行的行首起核对,终点正好在上一行行尾的折叠不与之相接、不核对,折叠留在旧区间,
// 并入的 `B` 显示在占位符之后像是节外内容。(边界审计第 312 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldable, foldedRanges, forceParsing } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, foldEnclosing } from '@/panels/Editor/codemirror-text-commands';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const SRC = ['## A', 'a', '# B', 'b'].join('\n');

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(): EditorView {
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement('div')),
    state: EditorState.create({ doc: SRC, selection: EditorSelection.cursor(0), extensions: [codeEditorBasicSetup, codeEditorTextCommands(), markdown()] }),
  });
  forceParsing(view, view.state.doc.length, 5000);
  views.push(view);
  return view;
}

/** 首行当前区域终点与折叠终点不一致的折叠。 */
function mismatched(state: EditorState): string[] {
  const out: string[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    const line = state.doc.lineAt(from);
    const now = foldable(state, line.from, line.to);
    if (!now || now.to !== to) out.push(`${from}-${to}`);
  });
  return out;
}

describe('折叠终点后一行的改动改变区域 → 折叠更新', () => {
  it('`## A` 折叠后删掉下一行 `# B` 的 `# ` → 折叠不停在旧终点', () => {
    const view = mount();
    expect(foldEnclosing(view)).toBe(true);
    expect(foldedRanges(view.state).size).toBe(1);

    const line3 = view.state.doc.line(3);
    view.dispatch({ changes: { from: line3.from, to: line3.from + 2 }, selection: EditorSelection.cursor(line3.from), userEvent: 'delete.backward' });
    forceParsing(view, view.state.doc.length, 5000);
    expect(view.state.doc.toString()).toBe('## A\na\nB\nb');
    expect(mismatched(view.state)).toEqual([]);
  });
});
