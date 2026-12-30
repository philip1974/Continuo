// @vitest-environment jsdom
// BDD: editor-find-widget / 单步替换后选中的「下一个匹配」取自替换后文档的匹配列表(VSCode replace() → research(true) →
// _moveToNextMatch → findDecorations.matchAfterPosition:在重算出的匹配里取起点 >= 起点位置的第一个),而不是从起点位置
// 重新开始匹配得到的、与匹配列表错位的范围;否则选中的不是一个匹配,再按「替换」不替换它、只跳到别处。
// 场景:`aaaaa` 查 `aa`(非正则)替换为 `a`。第一次替换选中 [0,2];第二次替换后文档 `aaaa`,匹配为 [0,2] [2,4],
// 起点 1 → VSCode 选中 [2,4];第三次替换它得 `aaa`。(边界审计第 312 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { history } from '@codemirror/commands';
import { setSearchQuery } from '@codemirror/search';
import { codeEditorFind, openFindPanel } from '../../panels/Editor/codemirror-find';
import { LiteralSearchQuery } from '../../panels/Editor/literal-search';
import { setLocale } from '../../i18n';

let view: EditorView | null = null;
beforeEach(() => {
  setLocale('zh');
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

function clickReplace(v: EditorView): void {
  const button = v.dom.querySelector<HTMLButtonElement>('.cm-search button[name="replace"]');
  if (!button) throw new Error('no replace button');
  button.click();
}

const sel = (v: EditorView) => [v.state.selection.main.from, v.state.selection.main.to];

describe('单步替换后的下一个匹配取自替换后文档的匹配列表(VSCode matchAfterPosition)', () => {
  it('`aaaaa` 查 `aa` 替换为 `a`:第二次替换后选中 [2,4],第三次替换它', () => {
    view = new EditorView({ state: EditorState.create({ doc: 'aaaaa', extensions: [history(), codeEditorFind] }), parent: document.body });
    openFindPanel(view);
    view.dispatch({ effects: setSearchQuery.of(new LiteralSearchQuery({ search: 'aa', literal: true, replace: 'a' })) });
    view.dispatch({ selection: EditorSelection.single(0) });
    clickReplace(view);
    expect(sel(view)).toEqual([0, 2]);
    clickReplace(view);
    expect(view.state.doc.toString()).toBe('aaaa');
    expect(sel(view)).toEqual([2, 4]);
    clickReplace(view);
    expect(view.state.doc.toString()).toBe('aaa');
  });
});
