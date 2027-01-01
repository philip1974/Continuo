// @vitest-environment jsdom
// BDD: editor-find-widget / 单步替换后选中的「下一个匹配」是替换后文档匹配列表(计数 / 高亮)里的一个,不是列表里没有的、紧接在一个匹配终点的空匹配。
// 场景:`ba` 查正则 `b|a*` 替换为 `a`。匹配 [0,1] `b`、[1,2] `a`;第一次按替换选中 [0,1],第二次替换得 `aa`,其匹配只有 [0,2]
//(行尾不再有空匹配:VSCode Searcher 上一个匹配到行尾即停,CodeMirror 游标跳过紧接上一个匹配的空匹配,计数同为 1)。
// 期望:替换后没有起点 >= 替换结尾(1)的匹配 → 绕回选中 [0,2](VSCode replace() → research(true) → matchAfterPosition 无则取第一个)。
// 现状:从前一个匹配终点重新起游标逐个扫,扫到 [0,2] 后从其终点 2 新起游标,新游标不知道上一个匹配,把 [2,2] 空匹配当成下一个
// 选中;它不在计数里,再按替换只跳回 [0,2] 不替换。(边界审计第 313 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { history } from '@codemirror/commands';
import { setSearchQuery } from '@codemirror/search';
import { codeEditorFind, openFindPanel } from '../../panels/Editor/codemirror-find';
import { RegexpSearchQuery } from '../../panels/Editor/literal-search';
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

describe('单步替换后的下一个匹配不取紧接匹配终点、计数里没有的空匹配', () => {
  it('`ba` 查 `b|a*` 替换为 `a`:替换后选中 [0,2],再按替换替换它', () => {
    view = new EditorView({ state: EditorState.create({ doc: 'ba', extensions: [history(), codeEditorFind] }), parent: document.body });
    openFindPanel(view);
    view.dispatch({ effects: setSearchQuery.of(new RegexpSearchQuery({ search: 'b|a*', regexp: true, replace: 'a' })) });
    view.dispatch({ selection: EditorSelection.single(0) });
    clickReplace(view);
    expect(sel(view)).toEqual([0, 1]);
    clickReplace(view);
    expect(view.state.doc.toString()).toBe('aa');
    expect(sel(view)).toEqual([0, 2]);
    clickReplace(view);
    expect(view.state.doc.toString()).toBe('a');
  });
});
