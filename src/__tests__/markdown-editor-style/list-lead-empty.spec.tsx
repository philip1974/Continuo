// @vitest-environment jsdom
// 真实 Crepe(不 mock):列表项首块不是段落(`- # 标题` / `- > 引用` / 围栏代码)时,Milkdown 的 list_item(`paragraph block*`)
// 在前面补的空段落不显示(标记与首块首行对齐由 milkdown-font-override.css 按首块类型算,真实布局见
// tests/e2e/markdown-editor-style.spec.ts)。光标 / 选区进到这个空段落时照常显示。见同目录 README.md。
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { $prose } from '@milkdown/kit/utils';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { LIST_LEAD_EMPTY_CLASS, listLeadEmptyPlugin } from '../../panels/Editor/milkdown-list-lead';

beforeAll(() => {
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
});

const editors: Crepe[] = [];

async function open(markdown: string, readonly = false): Promise<{ crepe: Crepe; view: EditorView }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({
    root,
    defaultValue: markdown,
    features: { [Crepe.Feature.ImageBlock]: false, [Crepe.Feature.Latex]: false },
  });
  crepe.editor.use($prose(() => listLeadEmptyPlugin()));
  if (readonly) crepe.setReadonly(true);
  editors.push(crepe);
  await crepe.create();
  return { crepe, view: crepe.editor.ctx.get<EditorView, 'editorView'>('editorView') };
}

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

const hidden = (view: EditorView): string[] =>
  [...view.dom.querySelectorAll(`li p.${LIST_LEAD_EMPTY_CLASS}`)].map((p) => p.nextElementSibling?.tagName ?? '');

describe('列表项首块前补的空段落', () => {
  it('首块是标题 / 引用 / 代码块 → 补的空段落带隐藏类;首块是段落的项、只有空段落的项不带', async () => {
    const { view } = await open(['- # Head', '', '- > quoted', '', '- ```js', '  a', '  ```', '', '- plain', '-', ''].join('\n'));
    expect(view.state.doc.firstChild!.firstChild!.firstChild!.content.size).toBe(0); // schema 补的空段落
    expect(hidden(view)).toEqual(['H1', 'BLOCKQUOTE', 'DIV']);
  });

  it('光标移进空段落 → 显示;移开 / 跨块选区 → 隐藏;打开时停在文首的默认选区不显示;只读预览隐藏', async () => {
    const { view } = await open('- # Head\n- next\n');
    const lead = 3; // doc > bullet_list > list_item > paragraph 的内容起点
    expect(view.state.doc.resolve(lead).parent.content.size).toBe(0);
    expect(view.state.selection.head).toBe(lead); // 打开时默认选区就在这个空段落里
    expect(hidden(view)).toEqual(['H1']);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lead)));
    expect(hidden(view)).toEqual([]);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lead, lead + 4)));
    expect(hidden(view)).toEqual(['H1']);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lead)));
    expect(hidden(view)).toEqual([]);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lead + 4)));
    expect(hidden(view)).toEqual(['H1']);
    // 在空段落里打字后它就不再是空段落
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lead)).insertText('x'));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 2)));
    expect(hidden(view)).toEqual([]);
    const ro = await open('1. ## Two\n', true);
    expect(hidden(ro.view)).toEqual(['H2']);
    ro.view.dispatch(ro.view.state.tr.setSelection(TextSelection.create(ro.view.state.doc, lead)));
    expect(hidden(ro.view)).toEqual(['H2']); // 预览恢复位置把选区设到这里也不显示
  });
});
