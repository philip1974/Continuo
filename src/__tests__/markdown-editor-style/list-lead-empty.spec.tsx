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

  // 第 215 轮 A1:此前光标移进空段落才去掉类 —— 编辑模式里浏览器的光标移动 / 点击跳过 display:none 的段落,进不去;预览设下的选区
  // 切回编辑后类被去掉,空行自己冒出来(布局跳动)。现在类与选区 / 模式无关,只由 CSS 在只读预览里隐藏(编辑模式照常显示、可编辑)
  it('类只跟文档走:光标移进空段落、跨块选区、预览 ↔ 编辑切换都不增减;打字后不再是空段落即去掉', async () => {
    const { crepe, view } = await open('- # Head\n- next\n');
    const lead = 3; // doc > bullet_list > list_item > paragraph 的内容起点
    expect(view.state.doc.resolve(lead).parent.content.size).toBe(0);
    expect(hidden(view)).toEqual(['H1']);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lead)));
    expect(hidden(view)).toEqual(['H1']);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lead, lead + 4)));
    expect(hidden(view)).toEqual(['H1']);
    crepe.setReadonly(true);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, lead)));
    expect(hidden(view)).toEqual(['H1']);
    crepe.setReadonly(false);
    view.dispatch(view.state.tr.setMeta('continuo-test', true)); // 只读切换后的下一次状态更新(不动选区)
    expect(hidden(view)).toEqual(['H1']);
    view.dispatch(view.state.tr.insertText('x', lead));
    expect(hidden(view)).toEqual([]);
    const ro = await open('1. ## Two\n', true);
    expect(hidden(ro.view)).toEqual(['H2']);
  });
});

// 第 215 轮 A1-3:长序号向左伸出,窄宽预览(左内边距下限 16px)里被滚动容器裁掉
describe('有序列表最长序号的字符数写到编辑区根的 --continuo-list-label-chars(CSS 据此留出左内边距)', () => {
  const chars = (view: EditorView): string => view.dom.style.getPropertyValue('--continuo-list-label-chars');

  it('取全篇有序列表(含嵌套)最长序号「数字 + 句点」的字符数;没有有序列表不写;改文档随之更新', async () => {
    const { view } = await open('- a\n\n1. one\n2. two\n\nx\n\n123456. six\n\n  1. nested\n');
    expect(chars(view)).toBe('7');
    const b = await open('- a\n- b\n');
    expect(chars(b.view)).toBe('');
    const c = await open('7. seven\n\nx\n\n- b\n\n  123456789. deep\n');
    expect(chars(c.view)).toBe('10');
    c.view.dispatch(c.view.state.tr.delete(0, c.view.state.doc.content.size));
    expect(chars(c.view)).toBe('');
  });
});
