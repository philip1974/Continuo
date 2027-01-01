// @vitest-environment jsdom
// BDD: editor-text-commands / 前置字符簇跨三个 bidi 段(U+110BD 凯提数字符号是 L、U+0600 阿拉伯数字符号是 AN、后接的 `1` 是 L,
//   层级 0 / 2 / 0)时,→ / ← 仍越过整个字形簇,且 → 再 ← 回到原位。VSCode MoveOperations.rightPosition / leftPosition 按
//   strings.nextCharLength / prevCharLength 逻辑移动(GB9b「Prepend ×」不断开,`𑂽؀1` 是一簇),文首 → 到 4、文末 ← 到 0;⌦ 删整簇。
//   Continuo:moveVisually 补丁(fd2f91852)只在落点落进紧挨的那一个同方向段时越过,簇跨三段时 → 先停在 2(簇中间),再 → 到 4,
//   ← 从 4 停在 3 —— 既停在簇中间,又 → / ← 不互逆(补丁前 0→2→3→4 至少可逆)。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(依赖 find-cluster-break 与 @codemirror/view 构建期补丁)。(边界审计第 345 轮)
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';

const DOC = '\u{110BD}\u06001';

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(CodeMirror 测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

function press(pos: number, key: string): EditorView {
  view?.destroy();
  view = new EditorView({
    state: EditorState.create({ doc: DOC, selection: EditorSelection.cursor(pos), extensions: [codeEditorBasicSetup] }),
    parent: document.body,
  });
  runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor');
  return view;
}

describe('前置字符簇跨三个 bidi 段时 → / ← 仍按整个字形簇', () => {
  it('⌦ 删整簇(既有行为,作对照)', () => {
    expect(press(0, 'Delete').state.doc.toString()).toBe('');
  });

  it('文首 → 越过整簇到 4(VSCode),不停在簇中间', () => {
    expect(press(0, 'ArrowRight').state.selection.main.head).toBe(4);
  });

  it('文末 ← 越过整簇回到 0', () => {
    expect(press(4, 'ArrowLeft').state.selection.main.head).toBe(0);
  });
});
