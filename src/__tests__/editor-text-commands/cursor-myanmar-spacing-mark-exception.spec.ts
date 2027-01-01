// @vitest-environment jsdom
// BDD: editor-text-commands / → 与 ⌦ 在缅文元音符号 ာ(U+102C)、ါ(U+102B)、送气符 း(U+1038)前断开字形簇:
//   这些字符的 General_Category 是 Mc,但 UAX #29 表 2 把它们(以及 U+1062–1064、1067–106D、1083、1087–108C、108F、109A–109C、
//   1A61、1A63、1A64、AA7B、AA7D、11720、11721)明确排除在 SpacingMark 之外,GraphemeBreakProperty.txt 里是 Other。
//   VSCode strings.nextCharLength 按该表(GraphemeBreakType)在 `က|ာ` 处断开:→ 一次到 1,⌦ 只删 က。
//   04fa16055 的 find-cluster-break 补丁把整个 \p{Mc} 当 SpacingMark,→ 一次跳到 2、⌦ 连 ာ 一起删(之前与 VSCode 一致)。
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

/** 光标放在文首按一次 key,返回 [光标位置, 文本]。 */
function pressAtStart(doc: string, key: string): [number, string] {
  view = new EditorView({
    state: EditorState.create({ doc, selection: EditorSelection.cursor(0), extensions: [codeEditorBasicSetup] }),
    parent: document.body,
  });
  runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor');
  return [view.state.selection.main.head, view.state.doc.toString()];
}

describe('缅文 ာ / း 不是 SpacingMark', () => {
  it('→ 在 ကာ(က + ာ U+102C)中间停下', () => {
    expect(pressAtStart('\u1000\u102Cx', 'ArrowRight')[0]).toBe(1);
  });

  it('→ 在 ကး(က + း U+1038)中间停下', () => {
    expect(pressAtStart('\u1000\u1038x', 'ArrowRight')[0]).toBe(1);
  });

  it('⌦ 在 ကာ 前只删 က', () => {
    expect(pressAtStart('\u1000\u102Cx', 'Delete')[1]).toBe('\u102Cx');
  });
});
