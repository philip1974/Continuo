// @vitest-environment jsdom
// 真实 Crepe 跑打过构建期补丁的 @milkdown / micromark 产物(milkdown-patched project,见 vitest.config.ts),经 MilkdownEditor 挂载。
// 第九十四轮审计 B 组(低频异常)的列表缺陷。见同目录 README.md;补丁见 scripts/vite-milkdown-link-href.ts,粘贴补全见
// src/panels/Editor/milkdown-paste.ts。
import React from 'react';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { Fragment, Slice } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { micromark } from 'micromark';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { moveBlock } from '../../panels/Editor/milkdown-block-move';
import { completeHeaderOnlyTables, pasteRepairedSlice, repairOpenSlice } from '../../panels/Editor/milkdown-paste';
import {
  patchMicromarkDocument,
  patchSanitizeLinkHref,
  patchSyncListOrder,
} from '../../../scripts/vite-milkdown-link-href';

const ROOT = path.resolve(__dirname, '../../..');
const instances = vi.hoisted(() => [] as Crepe[]);

vi.mock('@milkdown/crepe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@milkdown/crepe')>();
  class RecordingCrepe extends mod.Crepe {
    constructor(...args: ConstructorParameters<typeof mod.Crepe>) {
      super(...args);
      instances.push(this);
    }
  }
  return { ...mod, Crepe: RecordingCrepe };
});

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

const pageErrors: unknown[] = [];
const onError = (e: ErrorEvent): void => {
  pageErrors.push(e.error ?? e.message);
};

beforeAll(() => {
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
  window.addEventListener('error', onError);
});

afterEach(() => {
  cleanup();
  instances.length = 0;
  pageErrors.length = 0;
  document.body.innerHTML = '';
});

async function flush(ms = 20): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mount(markdown: string): Promise<EditorView> {
  render(<MilkdownEditor tabId="/t.md" defaultValue={markdown} />);
  for (let i = 0; i < 100; i++) {
    const crepe = instances.at(-1);
    try {
      const view = crepe?.editor.ctx.get<EditorView, 'editorView'>('editorView');
      if (view?.state) {
        await flush();
        return view;
      }
    } catch {
      /* 尚未就绪 */
    }
    await flush();
  }
  throw new Error('Crepe 未挂载');
}

function posAfter(view: EditorView, needle: string): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes(needle)) pos = p + node.text!.indexOf(needle) + needle.length;
  });
  if (pos < 0) throw new Error(`找不到 ${needle}`);
  return pos;
}

function caretAt(view: EditorView, pos: number): void {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}

function markdownOf(): string {
  return instances.at(-1)!.getMarkdown();
}

function paste(view: EditorView, data: Record<string, string>): void {
  const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { files: [], types: Object.keys(data), getData: (t: string) => data[t] ?? '' };
  view.dom.focus(); // 真实粘贴时编辑区有焦点(无焦点的粘贴不作用于文档,见 editor-clipboard)
  view.dom.dispatchEvent(e);
}

/** 粘贴有序列表文字进无序列表项中间(`aa|a`)。 */
async function pasteOrderedIntoBullet(markdown: string): Promise<EditorView> {
  const view = await mount(markdown);
  caretAt(view, posAfter(view, 'aa'));
  paste(view, { 'text/plain': '1. n1\n2. n2' });
  await flush();
  return view;
}

function firstItemPos(view: EditorView): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.type.name === 'list_item') pos = p;
  });
  return pos;
}

describe('粘贴有序列表文字进无序列表后移动 / 删除列表项:不改不相干的块,列表类型不被静默改掉', () => {
  it('⌥↓ 把首项移下去:标题仍是 `##`,列表仍是无序列表,内容都在', async () => {
    const view = await pasteOrderedIntoBullet('## Title\n\n- aaa\n- bbb\n- ccc\n');
    caretAt(view, posAfter(view, 'aan1'));
    expect(moveBlock(1)(view.state, view.dispatch)).toBe(true);
    await flush();
    const md = markdownOf();
    expect(md.startsWith('## Title\n')).toBe(true);
    expect(md).toMatch(/^- n2a$/m);
    expect(md).toMatch(/^- aan1$/m);
    expect(md).not.toMatch(/^\d+[.)] /m);
    expect(pageErrors).toEqual([]);
  });

  it('粘贴后各项的显示类型与保存一致:无序列表里不出现 `2.` 这样的有序项', async () => {
    const view = await pasteOrderedIntoBullet('## Title\n\n- aaa\n- bbb\n');
    const types: string[] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name === 'list_item') types.push(`${node.attrs.listType}:${node.attrs.label}`);
    });
    expect(types).toEqual(['bullet:•', 'bullet:•', 'bullet:•']);
    expect([...view.dom.querySelectorAll('.label.ordered')]).toHaveLength(0);
  });

  it('列表在文首:删掉第一项后输入,不抛错、按键生效', async () => {
    const view = await pasteOrderedIntoBullet('- aaa\n- bbb\n');
    const from = firstItemPos(view);
    const item = view.state.doc.nodeAt(from)!;
    expect(() => view.dispatch(view.state.tr.delete(from, from + item.nodeSize))).not.toThrow();
    caretAt(view, posAfter(view, 'n2'));
    expect(() => view.dispatch(view.state.tr.insertText('Z'))).not.toThrow();
    await flush();
    expect(markdownOf()).toContain('n2Z');
    expect(() => view.state.doc.check()).not.toThrow();
    expect(pageErrors).toEqual([]);
  });

  it('有序项放到无序列表首项(上游拖动语义):整个列表转成有序、各项序号与类型一致,前面的块不变', async () => {
    const view = await mount('### Keep\n\nintro\n\n- b1\n- b2\n\n1. o1\n2. o2\n');
    let src = -1;
    let target = -1;
    view.state.doc.descendants((node, p) => {
      if (node.type.name === 'list_item' && node.textContent === 'o2') src = p;
      if (target < 0 && node.type.name === 'bullet_list') target = p;
    });
    const moved = view.state.doc.nodeAt(src)!;
    const tr = view.state.tr.delete(src, src + moved.nodeSize);
    tr.insert(target + 1, moved);
    view.dispatch(tr);
    await flush();
    const md = markdownOf();
    expect(md.startsWith('### Keep\n\nintro\n')).toBe(true);
    const list = view.state.doc.nodeAt(target)!;
    expect(list.type.name).toBe('ordered_list');
    const items: string[] = [];
    list.forEach((li) => items.push(`${li.attrs.listType}:${li.attrs.label}:${li.textContent}`));
    expect(items).toEqual(['ordered:1.:o2', 'ordered:2.:b1', 'ordered:3.:b2']);
  });

  // 第九十五轮审计 A 组:上游转有序时一律设成松散(spread: true),紧凑列表保存后项间多出空行
  it.each([
    ['紧凑', '- b1\n- b2\n\n1. o1\n2. o2\n', /^1\. o2\n2\. b1\n3\. b2\n/],
    ['松散', '- b1\n\n- b2\n\n1. o1\n2. o2\n', /^1\. o2\n\n2\. b1\n\n3\. b2\n/],
  ])('%s无序列表因首项有序转成有序列表:保持原来的松紧', async (_label, markdown, expected) => {
    const view = await mount(markdown);
    let src = -1;
    let target = -1;
    view.state.doc.descendants((node, p) => {
      if (node.type.name === 'list_item' && node.textContent === 'o2') src = p;
      if (target < 0 && node.type.name === 'bullet_list') target = p;
    });
    const moved = view.state.doc.nodeAt(src)!;
    view.dispatch(view.state.tr.delete(src, src + moved.nodeSize).insert(target + 1, moved));
    await flush();
    expect(view.state.doc.nodeAt(target)!.type.name).toBe('ordered_list');
    expect(markdownOf()).toMatch(expected);
  });
});

describe('跨两个相邻子列表(有序 + 无序)复制,粘到列表项里', () => {
  it('粘贴成功、无页面错误,文档合法,复制的内容都在', async () => {
    const view = await mount('- p\n\n  1. o1\n  2. o2\n\n  - c1\n  - c2\n- q\n');
    const from = posAfter(view, 'o');
    const to = posAfter(view, 'c2') - 1;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
    const { dom, text } = view.serializeForClipboard(view.state.selection.content());
    caretAt(view, posAfter(view, 'q'));
    const before = view.state.doc;
    paste(view, { 'text/html': dom.innerHTML, 'text/plain': text });
    await flush();
    expect(pageErrors).toEqual([]);
    expect(view.state.doc.eq(before)).toBe(false);
    expect(() => view.state.doc.check()).not.toThrow();
    const md = markdownOf();
    expect(md.match(/o2/g)).toHaveLength(2);
    expect(md.match(/c1/g)).toHaveLength(2);
  });

  it('只接这一种错误:合规切片原样交给默认粘贴,其他异常照常抛出', async () => {
    const view = await mount('- p\n\n  1. o1\n\n  - c1\n- q\n');
    const ok = view.state.doc.slice(posAfter(view, 'p') - 1, posAfter(view, 'p'));
    expect(repairOpenSlice(ok)).toBe(ok);
    expect(pasteRepairedSlice(view, ok)).toBe(false);
    // 复制出的切片形状:打开的列表项,首子节点是列表(缺首段)
    const item = view.state.doc.firstChild!.firstChild!;
    const open = item.type.create(item.attrs, Fragment.from([item.child(1), item.child(2)]));
    const broken = new Slice(Fragment.from(open), 1, 1);
    const repaired = repairOpenSlice(broken)!;
    expect(repaired.content.firstChild!.firstChild!.type.name).toBe('paragraph');
    expect(repaired.openStart).toBe(2);
    expect(() => repaired.content.firstChild!.check()).not.toThrow();
    const other = new Error('other');
    const fake = {
      editable: true,
      state: { tr: { replaceSelection: () => { throw other; } } },
      dispatch: vi.fn(),
    } as unknown as EditorView;
    expect(() => pasteRepairedSlice(fake, broken)).toThrow(other);
    expect(fake.dispatch).not.toHaveBeenCalled();
  });
});

// 第九十五轮审计 A 组:切片里的表格只有表头行(选区止于表头格),默认粘贴补出没有格的数据行 → 改坏表格的事务被拦下,粘贴静默无反应
describe('选区从列表延伸到表格表头复制,粘贴有结果', () => {
  it.each([
    ['表头第一格', 'h1', 'h'],
    ['表头第二格', 'h2', 'h2'],
  ])('止于%s:粘贴成功,表格补一行空数据行,文档合法', async (_label, cell, upTo) => {
    const view = await mount('- item one\n\n| h1 | h2 |\n| --- | --- |\n| a | b |\n\nend\n');
    const from = posAfter(view, 'item ');
    const to = posAfter(view, cell) - cell.length + upTo.length;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
    const { dom, text } = view.serializeForClipboard(view.state.selection.content());
    caretAt(view, posAfter(view, 'end'));
    const before = view.state.doc;
    paste(view, { 'text/html': dom.innerHTML, 'text/plain': text });
    await flush();
    expect(pageErrors).toEqual([]);
    expect(view.state.doc.eq(before)).toBe(false);
    expect(() => view.state.doc.check()).not.toThrow();
    const tables: number[][] = [];
    view.state.doc.descendants((node) => {
      if (node.type.name !== 'table') return true;
      const rows: number[] = [];
      node.forEach((row) => rows.push(row.childCount));
      tables.push(rows);
      return false;
    });
    expect(tables).toHaveLength(2);
    // 粘进来的表:表头(到选区止处)+ 一行同列数的空数据行
    const pasted = tables[1]!;
    expect(pasted).toHaveLength(2);
    expect(pasted[1]).toBe(pasted[0]);
    const md = markdownOf();
    expect(md.match(/one/g)).toHaveLength(2);
    // 粘进来的表格写成合法的 GFM 表格:表头 + 分隔行 + 空数据行
    expect(md).toMatch(new RegExp(`\\| ${upTo} +\\|.*\\n\\| *:?-+.*\\n\\|(?: +\\|)+\\n`));
  });

  it('没有只含表头行的表格:切片原样', async () => {
    const view = await mount('- item one\n\n| h1 | h2 |\n| --- | --- |\n| a | b |\n');
    const whole = view.state.doc.slice(0, view.state.doc.content.size);
    expect(completeHeaderOnlyTables(whole)).toBe(whole);
  });
});

describe('缩进代码块后空一行接起始号非 1 的有序列表(CommonMark:是列表)', () => {
  it('解析成有序列表(起始号保留),编辑该项后不写出 `3\\.`', async () => {
    const view = await mount('    code\n\n3. item\n');
    const list = view.state.doc.child(1);
    expect(list.type.name).toBe('ordered_list');
    expect(list.attrs.order).toBe(3);
    caretAt(view, posAfter(view, 'item'));
    view.dispatch(view.state.tr.insertText('X'));
    await flush();
    const md = markdownOf();
    expect(md).toContain('3. itemX');
    expect(md).not.toContain('3\\.');
  });

  it('micromark 本身:与 CommonMark 参考实现一致(段落之后的行为不变)', () => {
    expect(micromark('    code\n\n3. item')).toBe('<pre><code>code\n</code></pre>\n<ol start="3">\n<li>item</li>\n</ol>');
    expect(micromark('    code\n\n-\n  foo')).toBe('<pre><code>code\n</code></pre>\n<ul>\n<li>foo</li>\n</ul>');
    expect(micromark('para\n3. item')).toBe('<p>para\n3. item</p>');
    expect(micromark('para\n\n3. item')).toBe('<p>para</p>\n<ol start="3">\n<li>item</li>\n</ol>');
  });
});

describe('段落后一行新开的容器里以空项 / 起始号非 1 的列表开头(CommonMark:是列表)', () => {
  it('`- item\\n  > -\\n  > - inner`:引用里是两项的列表(首项为空),编辑 inner 后照常保存', async () => {
    const view = await mount('- item\n  > -\n  > - inner\n');
    const quote = view.state.doc.firstChild!.firstChild!.child(1);
    expect(quote.type.name).toBe('blockquote');
    expect(quote.firstChild!.type.name).toBe('bullet_list');
    expect(quote.firstChild!.childCount).toBe(2);
    caretAt(view, posAfter(view, 'inner'));
    view.dispatch(view.state.tr.insertText('X'));
    await flush();
    expect(markdownOf()).toContain('  > - innerX');
  });

  it('micromark 本身:与 CommonMark 参考实现一致(打断段落的首个容器仍受限)', () => {
    expect(micromark('a\n- -')).toBe('<p>a</p>\n<ul>\n<li>\n<ul>\n<li></li>\n</ul>\n</li>\n</ul>');
    expect(micromark('a\n> 2. b')).toBe('<p>a</p>\n<blockquote>\n<ol start="2">\n<li>b</li>\n</ol>\n</blockquote>');
    expect(micromark('- a\n  - 2. b')).toBe('<ul>\n<li>a\n<ul>\n<li>\n<ol start="2">\n<li>b</li>\n</ol>\n</li>\n</ul>\n</li>\n</ul>');
    expect(micromark('a\n2. b')).toBe('<p>a\n2. b</p>');
    expect(micromark('foo\n*')).toBe('<p>foo\n*</p>');
  });
});

describe('列表回车后很快按下的字落在光标处(挂载后下一帧的选区还原不覆盖其间的输入)', () => {
  it('回车新建列表项,这一帧内输入 x 再输入 y → 得到 xy', async () => {
    const view = await mount('- a\n');
    caretAt(view, posAfter(view, 'a'));
    view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    view.dispatch(view.state.tr.insertText('x'));
    await flush(50);
    view.dispatch(view.state.tr.insertText('y'));
    await flush();
    expect(markdownOf()).toMatch(/^- xy$/m);
  });
});

describe('补丁本身', () => {
  const crepeDir = realpathSync(path.join(ROOT, 'node_modules/@milkdown/crepe'));
  const sibling = (dir: string, name: string): string => realpathSync(path.join(realpathSync(dir), '..', name));
  const kit = sibling(crepeDir, 'kit');
  const micromarkDir = realpathSync(path.join(ROOT, 'node_modules/micromark'));

  it('锚点命中真实产物(含 micromark 的 dev 产物)', () => {
    const preset = readFileSync(path.join(sibling(kit, 'preset-commonmark'), 'lib/index.js'), 'utf-8');
    const patched = patchSyncListOrder(patchSanitizeLinkHref(preset));
    expect(patched).toContain('listType: "bullet", label: "•"');
    expect(patched).toContain('setNodeMarkup(pos, orderedListType, { spread: node.attrs.spread })');
    // 上游 7.23.1 已含的修复(#2524 / #2522)不再回移:产物里原本就有
    expect(preset).toContain('pos + 1 + childOffset');
    const li = readFileSync(path.join(sibling(kit, 'components'), 'lib/list-item-block/index.js'), 'utf-8');
    expect(li).toContain('last.$anchor.doc !== state.doc');
    for (const f of ['lib', 'dev/lib']) {
      const doc = patchMicromarkDocument(readFileSync(path.join(micromarkDir, f, 'initialize/document.js'), 'utf-8'));
      expect(doc).toContain('currentConstruct.name !== "codeIndented"');
      expect(doc).toMatch(/self\.containerState\]\); self\.interrupt = undefined;\s*\/\/ Try another\./);
    }
  });

  it('锚点对不上(上游改了实现)时直接报错', () => {
    expect(() => patchSyncListOrder('var unrelated=1;')).toThrow(/syncListOrderPlugin/);
    expect(() => patchMicromarkDocument('var unrelated=1;')).toThrow(/micromark/);
  });

  it('renderer 构建、dev 预打包与 vitest 都经过这些补丁', () => {
    const src = readFileSync(path.join(ROOT, 'scripts/vite-milkdown-link-href.ts'), 'utf-8');
    expect(src).toMatch(/PRESET_COMMONMARK_BUNDLE\.test\(id\)\) return patchHrInputRule\(patchSyncListOrder\(patchSanitizeLinkHref\(code\)\)\)/);
    expect(src).toMatch(/MICROMARK_DOCUMENT\.test\(id\)\) return patchMicromarkDocument\(code\)/);
    expect(src).toMatch(/PATCHED_BUNDLE = new RegExp\([^)]*MICROMARK_DOCUMENT\.source/);
    const workspace = readFileSync(path.join(ROOT, 'vitest.config.ts'), 'utf-8');
    expect(workspace).toMatch(/MILKDOWN_PATCHED_INCLUDE = \[[^\]]*milkdown-list-integrity/);
  });
});
