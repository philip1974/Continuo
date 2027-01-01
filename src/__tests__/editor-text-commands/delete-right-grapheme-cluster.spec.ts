// @vitest-environment jsdom
// BDD: editor-text-commands / ⌦ 向右删一个完整字形簇(VSCode DeleteOperations.deleteRight → MoveOperations.rightPosition →
// strings.nextCharLength:按 UAX #29 字形簇规则,GB9a「× SpacingMark」、GB9b「Prepend ×」、GB6–8 谚文字母组合都不断开)。
// 天城文 `कि`(क + 元音符号 ि U+093F,SpacingMark)、泰文 `กำ`(ก + ำ U+0E33,SpacingMark)、谚文字母 `각`(ᄀ ᅡ ᆨ 三个
// 组合字母)光标在前按 ⌦ 整个删掉;CodeMirror findClusterBreak 只认 Extend / ZWJ / 区域旗帜,只删第一个码点,留下孤立的
// 元音符号 / 字母。(边界审计第 336 轮)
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

/** 光标放在文首按一次 ⌦,返回剩下的文本。 */
function deleteAtStart(doc: string): string {
  view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(0), extensions: [codeEditorBasicSetup] }),
    parent: document.body,
  });
  runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Delete' }), 'editor');
  return view.state.doc.toString();
}

describe('⌦ 向右删一个完整字形簇', () => {
  it('天城文辅音 + 元音符号(SpacingMark)一起删', () => {
    expect(deleteAtStart('\u0915\u093Fx')).toBe('x');
  });

  it('泰文辅音 + SARA AM(SpacingMark)一起删', () => {
    expect(deleteAtStart('\u0E01\u0E33x')).toBe('x');
  });

  it('谚文组合字母(L V T)一起删', () => {
    expect(deleteAtStart('\u1100\u1161\u11A8x')).toBe('x');
  });
});
