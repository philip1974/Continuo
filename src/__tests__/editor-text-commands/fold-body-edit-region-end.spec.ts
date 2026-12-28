// @vitest-environment jsdom
// BDD: editor-text-commands / 折叠内容里的改动(全部替换、程序化改动,光标不在折叠里)使起始行的区域终点变了 → 折叠换成新区间、保持折着,
// 不再藏住已不属于该区域的行。VSCode 依据:FoldingModel.update → FoldingRegions.sanitizeAndMerge,同起始行时用新算出的区域,
// isCollapsed = 旧折叠 && (终点相同 || 选区不在区域内)。现状:dropStaleFoldsFilter 只检查起点所在行被改到的折叠,
// 改动在折叠内容里时折叠按旧区间映射,`y = 2` 已回到顶层仍被藏在 `def a():` 的占位符后。(边界审计第 297 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldEffect, foldable, foldedRanges, forceParsing } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands } from '../../panels/Editor/codemirror-text-commands';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

/** 已折叠区域:首行号-末行号。 */
function folds(v: EditorView): string[] {
  const out: string[] = [];
  foldedRanges(v.state).between(0, v.state.doc.length, (from, to) => {
    out.push(`${v.state.doc.lineAt(from).number}-${v.state.doc.lineAt(to).number}`);
  });
  return out.sort();
}

async function mount(file: string, doc: string): Promise<EditorView> {
  await languageDescriptionFor(file)?.load();
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement('div')),
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: [codeEditorBasicSetup, codeEditorTextCommands(), pickLanguage(file)],
    }),
  });
  forceParsing(view, view.state.doc.length, 5000);
  views.push(view);
  return view;
}

describe('折叠内容里的改动使区域终点变了 → 折叠换成新区间', () => {
  it.each(['a.py', 'a.txt'])('%s:折叠 def 后把其中末行改成顶层 → 折叠缩到 1-2,y = 2 看得见', async (file) => {
    const view = await mount(file, 'def a():\n    x = 1\n    y = 2\nz = 3');
    const first = view.state.doc.line(1);
    view.dispatch({ effects: foldEffect.of(foldable(view.state, first.from, first.to)!) });
    expect(folds(view)).toEqual(['1-3']);

    // 光标在文末(不在折叠里);改的是折叠内容里的第 3 行
    const line3 = view.state.doc.line(3);
    view.dispatch({ changes: { from: line3.from, to: line3.from + 4 } });
    forceParsing(view, view.state.doc.length, 5000);

    const now = view.state.doc.line(1);
    expect(view.state.doc.lineAt(foldable(view.state, now.from, now.to)!.to).number).toBe(2);
    expect(folds(view)).toEqual(['1-2']);
  });
});
