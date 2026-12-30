// @vitest-environment jsdom
// BDD: editor-text-commands / ⌦ 不把缅文、高棉文、巴厘文的辅音叠写(辅音 + 叠写符 + 辅音,如缅文 `က္က`、高棉文 `ក្ក`、巴厘文 `ᬓ᭄ᬓ`)
//   当成一个字形簇整个删掉:只删第一个辅音连同叠写符,留下后一个辅音,与 → 一次走到的位置一致。
//   VSCode strings.nextCharLength 没有 GB9c(GraphemeBreakType 无 Indic_Conjunct_Break),叠写符 U+1039 / U+17D2 / U+1B44 是 Extend,
//   后一个辅音另起一簇。Intl.Segmenter(ICU 76+,Unicode 16 把 InCB=Linker 扩到这些文字)会把整个叠写连成一簇;
//   e657cafcf 只截断了天城文等 6 个 virama(U+094D/09CD/0ACD/0B4D/0C4D/0D4D),这些文字仍整串删。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(⌦ 走构建期补丁 continuoRightDeleteOffset)。(边界审计第 338 轮)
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

describe('⌦ 不跨叠写符删除', () => {
  it('缅文 က္က(က + ္ U+1039 + က):删 က္,留下 က', () => {
    expect(deleteAtStart('\u1000\u1039\u1000x')).toBe('\u1000x');
  });

  it('高棉文 ក្ក(ក + ្ U+17D2 + ក):删 ក្,留下 ក', () => {
    expect(deleteAtStart('\u1780\u17D2\u1780x')).toBe('\u1780x');
  });

  it('巴厘文 ᬓ᭄ᬓ(ᬓ + ᭄ U+1B44 + ᬓ):删 ᬓ᭄,留下 ᬓ', () => {
    expect(deleteAtStart('\u1B13\u1B44\u1B13x')).toBe('\u1B13x');
  });
});
