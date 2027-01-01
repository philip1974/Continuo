// @vitest-environment jsdom
// BDD: editor-text-commands / → 越过一个完整字形簇,不停在辅音与其后的元音符号(SpacingMark)中间。
//   VSCode CursorMoveCommands → MoveOperations.rightPosition:column + strings.nextCharLength(按 UAX #29,GB9a「× SpacingMark」
//   不断开),天城文 `कि`(क + ि U+093F)、泰文 `กำ`(ก + ำ U+0E33)按一次 → 到簇后。CodeMirror cursorCharRight 走
//   findClusterBreak(只认 Extend / ZWJ / 旗帜)停在 `क|ि`,要按两次;且与 ⌦(c906f7a92 起删整簇)不一致。
//   既有问题,非 c906f7a92 引入。不依赖构建期补丁。(边界审计第 337 轮)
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

/** 光标放在文首按一次 →,返回光标位置。 */
function rightOnceFromStart(doc: string): number {
  view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(0), extensions: [codeEditorBasicSetup] }),
    parent: document.body,
  });
  runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'ArrowRight' }), 'editor');
  return view.state.selection.main.head;
}

describe('→ 越过整个字形簇', () => {
  it('天城文 कि:一次到 2', () => {
    expect(rightOnceFromStart('\u0915\u093Fx')).toBe(2);
  });

  it('泰文 กำ:一次到 2', () => {
    expect(rightOnceFromStart('\u0E01\u0E33x')).toBe(2);
  });
});
