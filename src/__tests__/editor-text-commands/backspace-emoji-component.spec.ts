// @vitest-environment jsdom
// BDD: editor-text-commands / 退格删 emoji 按 VSCode 的 emoji 分量(DeleteOperations.getPositionAfterDeleteLeft →
// strings.getLeftDeleteOffset / getOffsetBeforeLastEmojiComponent):跳过肤色修饰符 / FE0F / 20E3,删掉其前的 emoji 基字符,
// 再连带前面一个 ZWJ。`👍🏽|` 退格整个删掉(此前 CodeMirror 只删肤色修饰符,留下 `👍`);ZWJ 家庭 `👨‍👩‍👧|` 退格只删最后一个
// 成员与它前面的 ZWJ 得 `👨‍👩|`(此前整串删掉);不是 emoji 的组合序列仍只删最后一个码点(`é` → `e`)。(边界审计第 310 轮)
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

/** 光标放在文末按一次退格,返回剩下的文本。 */
function backspaceAtEnd(doc: string): string {
  view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(doc.length), extensions: [codeEditorBasicSetup] }),
    parent: document.body,
  });
  runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Backspace' }), 'editor');
  const text = view.state.doc.toString();
  view.destroy();
  view = null;
  return text;
}

describe('退格删 emoji 按 VSCode 的 emoji 分量', () => {
  it('带肤色修饰符的 emoji 整个删掉', () => {
    expect(backspaceAtEnd('x\u{1F44D}\u{1F3FD}')).toBe('x');
  });

  it('ZWJ 序列只删最后一个成员与其前的 ZWJ', () => {
    expect(backspaceAtEnd('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}')).toBe('\u{1F468}\u200D\u{1F469}');
  });

  it('既有行为不变:组合附加符只删最后一个码点、❤️ 连同 FE0F 删掉', () => {
    expect(backspaceAtEnd('e\u0301')).toBe('e');
    expect(backspaceAtEnd('a\u2764\uFE0F')).toBe('a');
  });
});
