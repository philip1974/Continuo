// @vitest-environment jsdom
// BDD: editor-text-commands / ⌦ 与 → 在格式控制字符(零宽空格 U+200B 等 Cf,GCB=Control)两侧断开字形簇:
//   UAX #29 的 Control 不只 C0 / C1 控制字符,还包括 U+00AD、U+200B、U+200E / U+200F、U+2060–U+2064、U+FEFF 等 Cf(除 ZWNJ / ZWJ /
//   前置连写标记)与 U+2028 / U+2029。VSCode breakBetweenGraphemeBreakType 先判 GB4 / GB5(Control 两侧总断开),再判 GB9a / GB9b,
//   所以 `؀|​`、`​|ि` 都断开,⌦ 只删一个字符、→ 只走一个字符。08a1b1e6c 的 continuoNoBreak 只把 < 32 与 0x7F–0x9F 当 Control,
//   Prepend 后的零宽空格、零宽空格后的元音附标仍连成一簇。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(依赖 find-cluster-break 与 @codemirror/commands 构建期补丁)。(边界审计第 339 轮)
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

describe('格式控制字符两侧另起一簇', () => {
  it('⌦ 在 ؀ + 零宽空格前只删 ؀', () => {
    expect(press('\u0600\u200Bx', 'Delete').state.doc.toString()).toBe('\u200Bx');
  });
  it('⌦ 在零宽空格 + 元音附标前只删零宽空格', () => {
    expect(press('\u200B\u093Fx', 'Delete').state.doc.toString()).toBe('\u093Fx');
  });
  it('→ 在零宽空格 + 元音附标前只走一个字符', () => {
    expect(press('\u200B\u093Fx', 'ArrowRight').state.selection.main.head).toBe(1);
  });
});
