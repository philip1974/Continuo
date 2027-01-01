// @vitest-environment jsdom
// BDD: editor-text-commands / ⌦ 不把印度文字的辅音连写(辅音 + virama + 辅音,如天城文 `क्ष`、孟加拉文 `ক্ষ`)当成一个字形簇整个删掉:
//   只删第一个辅音连同其后的 virama(`क्` / `ক্`),留下后一个辅音。VSCode strings.nextCharLength 的字形簇规则只有
//   GB3–GB13 里不带 InCB 的那些(GraphemeBreakType 没有 Indic_Conjunct_Break 类别,没有 Unicode 15.1 的 GB9c),
//   virama 是 Extend(GB9)跟前面的辅音,后一个辅音另起一簇。c906f7a92 改用 Intl.Segmenter(ICU 74+ 含 GB9c)后把整个连写删掉;
//   之前(findClusterBreak)只删 `क्`,与 VSCode 一致。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(⌦ 走构建期补丁 continuoRightDeleteOffset)。(边界审计第 337 轮)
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

describe('⌦ 不跨 virama 连写删除', () => {
  it('天城文 क्ष(क + ् + ष):删 क्,留下 ष', () => {
    expect(deleteAtStart('\u0915\u094D\u0937x')).toBe('\u0937x');
  });

  it('孟加拉文 ক্ষ(ক + ্ + ষ):删 ক্,留下 ষ', () => {
    expect(deleteAtStart('\u0995\u09CD\u09B7x')).toBe('\u09B7x');
  });
});
