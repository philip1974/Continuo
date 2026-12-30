// @vitest-environment jsdom
// BDD: editor-text-commands / ⌦ 不把前置字符(Prepend,如阿拉伯数字符号 U+0600)与紧随其后的制表符当成一个字形簇:
//   UAX #29 GB5「÷ Control」优先于 GB9b「Prepend ×」,制表符是 Control。VSCode breakBetweenGraphemeBreakType 先判 GB3–GB5,
//   在 `؀|\t` 处断开,⌦ 只删 ؀。04fa16055 的 find-cluster-break 补丁(continuoNoBreak)对 Prepend 后任何字符都不断开,
//   ⌦ 把 ؀ 与制表符一起删(之前与 VSCode 一致)。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(依赖 find-cluster-break 与 @codemirror/commands 构建期补丁)。(边界审计第 338 轮)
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

describe('Prepend 后的制表符另起一簇', () => {
  it('⌦ 在 ؀\\t 前只删 ؀,留下制表符', () => {
    view = new EditorView({
      state: EditorState.create({ doc: '\u0600\tx', selection: EditorSelection.cursor(0), extensions: [codeEditorBasicSetup] }),
      parent: document.body,
    });
    runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Delete' }), 'editor');
    expect(view.state.doc.toString()).toBe('\tx');
  });
});
