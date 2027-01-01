// BDD: editor-find-widget / 处数很多的全部替换不移动同一行内的折叠块端点(边界审计第 160 轮)
// @vitest-environment jsdom
// BDD: editor-find-widget / 处数 ≥ 1000 的「全部替换」后,折叠块的范围与逐条替换(< 1000 处)时一致。
// 现状:bulkChanges 只在选区 / 查找范围端点与「间隙含换行」处断开。折叠块的端点落在合成段内部时按整段映射:
// 收尾行 `  } else {` 上折叠终点(`}` 之前)两侧都有匹配(把空格换成别的)→ 终点退到行首,缩进露在占位符外。
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { history } from '@codemirror/commands';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { codeEditorFind, openFindPanel, replaceAllMatches } from '../../panels/Editor/codemirror-find';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

interface Query {
  readonly search: string;
  readonly replace: string;
  readonly regexp?: boolean;
}

/** viaCommand=false:把同样的匹配逐条放进一个事务(< 1000 处时「全部替换」走的路径),作对照。 */
function foldsAfter(doc: string, q: Query, fold: { from: number; to: number }, viaCommand: boolean): string[] {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(doc.length),
      extensions: [history(), codeFolding(), codeEditorFind],
    }),
    parent: document.body,
  });
  openFindPanel(view);
  const query = new SearchQuery(q);
  view.dispatch({ effects: setSearchQuery.of(query) });
  view.dispatch({ effects: foldEffect.of(fold) });
  if (viaCommand) expect(replaceAllMatches(view)).toBe(true);
  else {
    const changes: { from: number; to: number; insert: string }[] = [];
    const cursor = query.getCursor(view.state);
    for (let r = cursor.next(); !r.done; r = cursor.next()) {
      changes.push({ from: r.value.from, to: r.value.to, insert: q.replace });
    }
    expect(changes.length).toBeGreaterThanOrEqual(1000);
    view.dispatch({ changes });
  }
  const out: string[] = [];
  foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => {
    out.push(JSON.stringify(view.state.sliceDoc(from, to)));
  });
  view.destroy();
  return out;
}

describe('全部替换(≥ 1000 处):折叠块范围与逐条替换一致', () => {
  it('收尾行 `  } else {` 上折叠终点两侧都有匹配(空格 → __)', () => {
    const head = 'x y z\n'.repeat(600);
    const block = 'if (q) {\n  y;\n  } else {\n';
    const doc = `${head}${block}${'x y z\n'.repeat(600)}`;
    // 折叠:`if (q) {` 行尾 → 收尾行的 `}` 之前
    const fold = { from: head.length + 'if (q) {'.length, to: head.length + 'if (q) {\n  y;\n  '.length };
    const q = { search: ' ', replace: '__' };
    expect(foldsAfter(doc, q, fold, true)).toEqual(foldsAfter(doc, q, fold, false));
  });
});
