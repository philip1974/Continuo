// @vitest-environment jsdom
// BDD: editor-text-commands / 阿拉伯文前置字符(Prepend,如 U+0600 阿拉伯数字符号、U+06DD 经文结束符)后接欧洲数字 / 扩展阿拉伯-印度数字 / 拉丁字母
//   时,→ / ← / ⇧→ 越过整个字形簇,与 ⌦(删整簇)一致。VSCode MoveOperations.rightPosition / leftPosition 按 strings.nextCharLength /
//   prevCharLength(GB9b「Prepend ×」不断开,逻辑顺序移动),`؀123` 文首 → 到 2、⌦ 删 `؀1`。Continuo:find-cluster-break 补丁(04fa16055)
//   已让 Prepend 不断开(⌦ 删 `؀1`),但 CodeMirror moveVisually 把落点夹在 bidi 段内 —— U+0600 是 AN(层级 2)、后面的 `1` 按 W7 变 L
//  (层级 0),两段不同 → 停在 `؀|1` 中间,与 ⌦ / ⌃T / 可见列的簇边界不一致。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(依赖 find-cluster-break 构建期补丁)。(边界审计第 344 轮)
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

function press(doc: string, pos: number, key: string, shiftKey = false): EditorView {
  view?.destroy();
  view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(pos), extensions: [codeEditorBasicSetup] }),
    parent: document.body,
  });
  runScopeHandlers(view, new KeyboardEvent('keydown', { key, shiftKey }), 'editor');
  return view;
}

describe('前置字符跨 bidi 层级时 → / ← 仍按整个字形簇', () => {
  it('⌦ 删整簇 `؀1`(既有行为,作对照)', () => {
    expect(press('\u0600123', 0, 'Delete').state.doc.toString()).toBe('23');
  });

  it('`؀123` 文首 → 到 2(VSCode),不停在 `؀|1`', () => {
    expect(press('\u0600123', 0, 'ArrowRight').state.selection.main.head).toBe(2);
  });

  it('`؀123` 光标在 2 按 ← 回到 0', () => {
    expect(press('\u0600123', 2, 'ArrowLeft').state.selection.main.head).toBe(0);
  });

  it('⇧→ 选中整簇 `؀1`', () => {
    const { main } = press('\u0600123', 0, 'ArrowRight', true).state.selection;
    expect([main.from, main.to]).toEqual([0, 2]);
  });

  it('`۝۱۲`(U+06DD + 扩展阿拉伯-印度数字)文首 → 到 2,与 ⌦ 删 `۝۱` 一致', () => {
    expect(press('\u06DD\u06F1\u06F2', 0, 'Delete').state.doc.toString()).toBe('\u06F2');
    expect(press('\u06DD\u06F1\u06F2', 0, 'ArrowRight').state.selection.main.head).toBe(2);
  });
});
