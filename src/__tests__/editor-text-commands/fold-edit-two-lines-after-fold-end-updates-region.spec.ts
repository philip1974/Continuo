// @vitest-environment jsdom
// BDD: editor-text-commands / 折叠终点与改动之间隔着空行时,改动让折叠区域变了 → 折叠随之更新(展开或换成新区间),不留与首行区域不符的折叠。
// 场景:Markdown `## A` 节(节与下一个标题之间按常见写法空一行)折叠(区域不含节尾空行,只藏 `a`),把 `# B` 的 `# ` 删掉:`B`、`b` 并入 A 节,A 的区域变长。
// 期望:折叠不再停在旧终点(VSCode 依据:FoldingModel.update 每次改动后整篇重算区域,sanitizeAndMerge 里终点变了的折叠不再折着)。
// 现状:dropStaleFoldsFilter 只核对终点不早于「第一处改动所在行的上一行行尾」的折叠;节尾空行不在区域里,折叠终点在两行之前,
// 不核对,折叠留在旧区间,并入的 `B` 显示在占位符之后像是节外内容(紧挨着没有空行时已按此修过)。(边界审计第 313 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldable, foldedRanges, forceParsing } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, foldEnclosing } from '../../panels/Editor/codemirror-text-commands';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const SRC = ['## A', 'a', '', '# B', 'b'].join('\n');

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

describe('折叠终点与改动隔着空行、改动改变区域 → 折叠更新', () => {
  it('`## A` 折叠后删掉空行之后 `# B` 的 `# ` → 折叠不停在旧终点', () => {
    const view = mount();
    expect(foldEnclosing(view)).toBe(true);
    expect(foldedRanges(view.state).size).toBe(1);

    const line4 = view.state.doc.line(4);
    view.dispatch({ changes: { from: line4.from, to: line4.from + 2 }, selection: EditorSelection.cursor(line4.from), userEvent: 'delete.backward' });
    forceParsing(view, view.state.doc.length, 5000);
    expect(view.state.doc.toString()).toBe('## A\na\n\nB\nb');
    expect(mismatched(view.state)).toEqual([]);
  });
});
