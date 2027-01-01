// @vitest-environment jsdom
// BDD: editor-text-commands / 标签字符(U+E0020–U+E007F,GCB=Extend)后的元音附标不另起一簇:
//   标签字符是 Cf,但 UAX #29 把它归为 Extend(不是 Control),GB9a「× SpacingMark」照常生效;VSCode getGraphemeBreakType 给它 Extend,
//   breakBetweenGraphemeBreakType 不在 `a󠁧|ि` 断开,→ 一步越过整个 `a󠁧ि`、⌦ 一次删掉它。ecbdcea26 的 continuoControl 按 \p{Cf} 判
//   Control,把标签字符也算进去,`󠁧|ि` 被 GB5 断开(ecbdcea26 之前不断开)。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(依赖 find-cluster-break 与 @codemirror/commands 构建期补丁)。(边界审计第 340 轮)
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(CodeMirror 测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

function press(doc: string, key: string) {
  view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(0), extensions: [codeEditorBasicSetup] }),
    parent: document.body,
  });
  runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor');
  return view;
}

describe('标签字符是 Extend,不是 Control', () => {
  it('→ 越过 a + 标签字符 + 元音附标', () => {
    expect(press('a\u{E0067}\u093Fx', 'ArrowRight').state.selection.main.head).toBe(4);
  });
  it('⌦ 一次删掉 a + 标签字符 + 元音附标', () => {
    expect(press('a\u{E0067}\u093Fx', 'Delete').state.doc.toString()).toBe('x');
  });
});
