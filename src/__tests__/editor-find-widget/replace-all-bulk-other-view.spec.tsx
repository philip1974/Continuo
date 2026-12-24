// BDD: editor-find-widget / 处数很多的全部替换套进同文档的其它视图时,那里的折叠块 / 光标不漂(普通行上的几处不合并)(边界审计第 161 轮)
// @vitest-environment jsdom
// BDD: editor-find-widget / 处数 ≥ 1000 的「全部替换」后,同一文档在另一个编辑器组里的折叠块与光标,与逐条替换(< 1000 处)时一致。
// 现状:bulkChanges 只拿发起视图自己的选区 / 查找范围 / 折叠端点当断点;合成后的 ChangeSet 经 CodeEditor 的 shareDocChange 原样
// 套进同一文档的其它视图(及各组缓存状态),那些视图自己的折叠端点、光标落在合成段内部 → 按整段映射:折叠终点退到行首(缩进露在
// 占位符外)、换行并成空格时折叠块整个被展开、光标跳到合成段末尾。
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, Transaction, type ChangeSet } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { history } from '@codemirror/commands';
import { codeFolding, foldEffect, foldedRanges } from '@codemirror/language';
import { codeEditorFind, openFindPanel, replaceAllMatches } from '../../panels/Editor/codemirror-find';
import { selectionGrowingAtEdges } from '../../panels/Editor/minimal-change';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

interface Query {
  readonly search: string;
  readonly replace: string;
  readonly regexp?: boolean;
}

/** 发起视图(没有折叠、光标在文末)执行「全部替换」时发出的 ChangeSet;viaCommand=false → 同样的匹配逐条放进一个事务,作对照。 */
function changesOf(doc: string, q: Query, viaCommand: boolean): ChangeSet {
  let sent: ChangeSet | null = null;
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(doc.length),
      extensions: [
        history(),
        codeFolding(),
        codeEditorFind,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) sent = u.changes;
        }),
      ],
    }),
    parent: document.body,
  });
  openFindPanel(view);
  const query = new SearchQuery(q);
  view.dispatch({ effects: setSearchQuery.of(query) });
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
  view.destroy();
  return sent!;
}

/** 另一个编辑器组里同一文档的视图:照 CodeEditor 的接收方(registerDocChangeReceiver)套用发来的修改。 */
function otherViewAfter(doc: string, changes: ChangeSet, fold: { from: number; to: number }, cursor: number): { folds: string[]; cursor: string } {
  let state = EditorState.create({ doc, selection: EditorSelection.single(cursor), extensions: [history(), codeFolding()] });
  state = state.update({ effects: foldEffect.of(fold) }).state;
  state = state.update({
    changes,
    selection: selectionGrowingAtEdges(state.selection, changes),
    annotations: Transaction.addToHistory.of(false),
  }).state;
  const folds: string[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => void folds.push(JSON.stringify(state.sliceDoc(from, to))));
  const head = state.selection.main.head;
  return { folds, cursor: JSON.stringify(state.sliceDoc(state.doc.lineAt(head).from, head)) };
}

describe('全部替换(≥ 1000 处):同一文档另一个编辑器组里的折叠块 / 光标与逐条替换一致', () => {
  const head = 'x y z\n'.repeat(600);
  const block = 'if (q) {\n  y;\n  } else {\n';
  const doc = `${head}${block}${'x y z\n'.repeat(600)}`;
  // 另一组里折叠:`if (q) {` 行尾 → 收尾行的 `}` 之前;光标在收尾行 `}` 之后
  const fold = { from: head.length + 'if (q) {'.length, to: head.length + 'if (q) {\n  y;\n  '.length };
  const cursor = head.length + 'if (q) {\n  y;\n  }'.length;

  it('空格 → __:折叠终点不退到行首,光标留在 `}` 之后', () => {
    const q = { search: ' ', replace: '__' };
    expect(otherViewAfter(doc, changesOf(doc, q, true), fold, cursor)).toEqual(otherViewAfter(doc, changesOf(doc, q, false), fold, cursor));
  });

  // 已知取舍:把多行并成一行(每处匹配自身含换行)必须合并才不冻结(10 万行 ≈ 16 秒),另一个视图里落在其中的折叠块会被展开
});
