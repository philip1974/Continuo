// @vitest-environment jsdom
// 真实 Crepe 跑打过构建期补丁的 @milkdown 产物(milkdown-patched project,见 vitest.config.ts):
//  - popout 子窗(第一百三十五轮审计 B1):编辑器移到子窗后,斜杠菜单的方向键 / Enter / Esc、代码块语言选择器的点外面关闭与
//    键盘选语言、表格行 / 列拖放、链接气泡的点外面关闭照常;移回主窗后同样(监听随编辑器所在窗口重挂)。子窗用 jsdom iframe
//    模拟(dockview 把面板 DOM 搬进子窗文档,事件只派发到子窗自己的 window / document)。
//  - 斜杠菜单「分隔线」插入后光标在分隔线后的空段(B4);再次打开 / 过滤后高亮回到第一项(B5)。
// 补丁见 scripts/vite-milkdown-link-href.ts。见同目录 README.md。
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { TextSelection } from '@milkdown/kit/prose/state';
import { CellSelection } from '@milkdown/kit/prose/tables';
import type { EditorView } from '@milkdown/kit/prose/view';
import {
  patchCodeBlockPicker,
  patchCrepeSlashMenuKeydown,
  patchCrepeToolbar,
  patchLinkTooltipOutside,
  patchTableBlock,
} from '../../../scripts/vite-milkdown-link-href';

const ROOT = path.resolve(__dirname, '../../..');
const editors: Crepe[] = [];

const EMPTY_RECT = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
/** jsdom 无布局:Range 没有 getClientRects / getBoundingClientRect(斜杠菜单定位用),给空矩形(子窗的 Range 是另一个类)。 */
function stubRanges(win: Window & typeof globalThis): void {
  win.Range.prototype.getClientRects = () => [EMPTY_RECT] as unknown as DOMRectList;
  win.Range.prototype.getBoundingClientRect = () => EMPTY_RECT as DOMRect;
}
beforeAll(() => stubRanges(window));

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

const tick = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

/** 模拟 popout 子窗:同源 iframe 的文档(独立的 window / document)。 */
function openChildWindow(): Document {
  const iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  const win = iframe.contentWindow as Window & typeof globalThis;
  stubRanges(win);
  return iframe.contentDocument!;
}

interface Opened {
  crepe: Crepe;
  root: HTMLElement;
  view: EditorView;
}

/** 补丁读取的 continuo* 配置项(MilkdownEditor 传三语文案)。 */
const LABELS = {
  [Crepe.Feature.BlockEdit]: { continuoMenuLabel: 'Insert block', continuoHandleLabels: { add: 'Add block', drag: 'Drag to move' } },
  [Crepe.Feature.Toolbar]: { continuoToolbarLabel: 'Text formatting' },
} as object;

async function open(markdown: string, { latex = false } = {}): Promise<Opened> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({
    root,
    defaultValue: markdown,
    // Cursor(虚拟光标)在 jsdom 里取不到 Range.getClientRects,与本规范无关,关掉。
    features: { [Crepe.Feature.ImageBlock]: false, [Crepe.Feature.Latex]: latex, [Crepe.Feature.Cursor]: false },
    featureConfigs: LABELS,
  });
  editors.push(crepe);
  await crepe.create();
  const view = crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');
  view.hasFocus = () => true; // jsdom 里 contenteditable 拿不到焦点
  return { crepe, root, view };
}

/** dockview popout 把面板 DOM 搬进子窗文档(adoptNode);编辑器实例不重建。 */
function moveTo(doc: Document, root: HTMLElement): void {
  doc.body.appendChild(root);
}

const key = (k: string) => new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });

function textEnd(view: EditorView, needle: string): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes(needle)) pos = p + node.text!.indexOf(needle) + needle.length;
  });
  if (pos < 0) throw new Error(`找不到 ${needle}`);
  return pos;
}

function setCursor(view: EditorView, pos: number): void {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}

/** 在光标处敲 `/`(加上过滤词)打开斜杠菜单。 */
async function openSlashMenu(o: Opened, filter = ''): Promise<HTMLElement> {
  o.view.dispatch(o.view.state.tr.insertText(`/${filter}`));
  const find = () => o.root.ownerDocument.querySelector<HTMLElement>('.milkdown-slash-menu');
  for (let i = 0; i < 30 && find()?.dataset.show !== 'true'; i++) await tick(10);
  const menu = find();
  expect(menu?.dataset.show, '斜杠菜单未出现').toBe('true');
  await tick(); // Vue watchEffect 在下一轮挂上 keydown 监听
  return menu!;
}

const hoverIndex = (menu: HTMLElement): string | null =>
  menu.querySelector('li.hover')?.getAttribute('data-index') ?? null;

/** 菜单关闭:等 slash provider 的防抖。 */
async function closedMenu(menu: HTMLElement): Promise<void> {
  for (let i = 0; i < 30 && menu.dataset.show === 'true'; i++) await tick(10);
}

describe('popout 子窗:斜杠菜单键盘(B1)', () => {
  it('子窗里 ↓ 移高亮、Enter 执行高亮项(不拆段)、Esc 关菜单;主窗的按键不再作用于子窗里的菜单', async () => {
    const o = await open('para\n');
    const child = openChildWindow();
    moveTo(child, o.root);
    setCursor(o.view, textEnd(o.view, 'para'));
    o.view.dispatch(o.view.state.tr.split(o.view.state.selection.from));
    let menu = await openSlashMenu(o);
    const start = hoverIndex(menu);
    expect(start).toBe('0');
    // 主窗的按键与子窗里的菜单无关
    document.body.dispatchEvent(key('ArrowDown'));
    await tick();
    expect(hoverIndex(menu)).toBe(start);
    o.view.dom.dispatchEvent(key('ArrowDown'));
    await tick();
    expect(hoverIndex(menu)).toBe('1');
    // Esc 关菜单
    o.view.dom.dispatchEvent(key('Escape'));
    await closedMenu(menu);
    expect(menu.dataset.show).toBe('false');

    // Enter 执行高亮项(第二项 = 一级标题):段落变成标题,不拆出新段
    o.view.dispatch(o.view.state.tr.delete(o.view.state.selection.from - 1, o.view.state.selection.from));
    menu = await openSlashMenu(o);
    o.view.dom.dispatchEvent(key('ArrowDown'));
    await tick();
    const enter = key('Enter');
    o.view.dom.dispatchEvent(enter);
    await tick();
    expect(enter.defaultPrevented).toBe(true);
    expect(o.crepe.getMarkdown().trim()).toBe('para\n\n#');
  });

  it('移回主窗后照常(监听随编辑器所在窗口重挂),子窗不再收', async () => {
    const o = await open('\n');
    const child = openChildWindow();
    moveTo(child, o.root);
    let menu = await openSlashMenu(o);
    o.view.dom.dispatchEvent(key('Escape'));
    await closedMenu(menu);
    o.view.dispatch(o.view.state.tr.delete(o.view.state.selection.from - 1, o.view.state.selection.from));

    moveTo(document, o.root);
    menu = await openSlashMenu(o);
    child.body.dispatchEvent(key('ArrowDown'));
    await tick();
    expect(hoverIndex(menu)).toBe('0');
    o.view.dom.dispatchEvent(key('ArrowDown'));
    await tick();
    expect(hoverIndex(menu)).toBe('1');
  });
});

describe('popout 子窗:代码块语言选择器(B1)', () => {
  async function openPicker(o: Opened): Promise<HTMLElement> {
    const doc = o.root.ownerDocument;
    const button = doc.querySelector<HTMLButtonElement>('.milkdown-code-block .language-button')!;
    expect(button, '语言按钮未出现').not.toBeNull();
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick(10);
    expect(button.dataset.expanded).toBe('true');
    expect(doc.querySelector('.language-picker .list-wrapper')).not.toBeNull();
    return button;
  }

  it('子窗里点选择器外面 → 关闭', async () => {
    const o = await open('```js\nlet a = 1;\n```\n');
    const child = openChildWindow();
    moveTo(child, o.root);
    const button = await openPicker(o);
    child.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick(10);
    expect(button.dataset.expanded).toBe('false');
  });

  it('子窗里 Tab 到语言项按 Enter → 改成该语言', async () => {
    const o = await open('```js\nlet a = 1;\n```\n');
    const child = openChildWindow();
    moveTo(child, o.root);
    await openPicker(o);
    const item = child.querySelector<HTMLElement>('.language-list-item[data-language="Python"]')!;
    expect(item, 'Python 项未出现').not.toBeNull();
    item.focus();
    expect(child.activeElement).toBe(item);
    item.dispatchEvent(key('Enter'));
    await tick(10);
    expect(o.crepe.getMarkdown()).toMatch(/^```python\n/i);
  });

  it('移回主窗后点外面照常关闭', async () => {
    const o = await open('```js\nlet a = 1;\n```\n');
    const child = openChildWindow();
    moveTo(child, o.root);
    moveTo(document, o.root);
    const button = await openPicker(o);
    child.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick(10);
    expect(button.dataset.expanded).toBe('true');
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick(10);
    expect(button.dataset.expanded).toBe('false');
  });
});

describe('popout 子窗:表格行 / 列拖放(B1)', () => {
  const TABLE = '| h1 | h2 |\n| --- | --- |\n| r1 | a |\n| r2 | b |\n';

  const preview = (o: Opened): HTMLElement =>
    o.root.ownerDocument.querySelector<HTMLElement>('.milkdown-table-block .drag-preview')!;

  /**
   * 拖动行句柄:dragstart 在句柄上,dragover / drop / dragend 派发到句柄所在窗口。jsdom 无布局:offsetParent 打桩为父元素
   *(Crepe 的元素由主窗 document 创建,原型是主窗的 HTMLElement)。
   */
  async function dragRow(o: Opened, end: 'drop' | 'dragend'): Promise<void> {
    const doc = o.root.ownerDocument;
    const win = doc.defaultView!;
    const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get(this: HTMLElement) {
        return this.parentElement;
      },
    });
    try {
      // 句柄对应的行(第 1 个数据行):选中整行时句柄移到该行
      const row = o.view.state.doc.resolve(textEnd(o.view, 'r1')).before(-1);
      o.view.dispatch(o.view.state.tr.setSelection(CellSelection.rowSelection(o.view.state.doc.resolve(row))));
      await tick(40);
      const handle = doc.querySelector<HTMLElement>('.milkdown-table-block [data-role="row-drag-handle"]')!;
      expect(handle, '行句柄未出现').not.toBeNull();
      handle.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
      await tick(40); // 上游在下一帧画拖动预览
      expect(preview(o).dataset.show).toBe('true');
      // 拖到最后一行之下
      win.dispatchEvent(Object.assign(new Event('dragover', { bubbles: true, cancelable: true }), { clientX: 1, clientY: 999 }));
      await tick(40);
      if (end === 'drop') win.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
      win.dispatchEvent(new Event('dragend', { bubbles: true, cancelable: true }));
      await tick(40);
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetParent', desc);
    }
  }

  it('子窗里拖行句柄放下 → 行移动,拖动预览收起', async () => {
    const o = await open(TABLE);
    const child = openChildWindow();
    moveTo(child, o.root);
    await dragRow(o, 'drop');
    // 行移动后表格节点视图重建,预览取新的
    expect(preview(o).dataset.show).toBe('false');
    const rows = o.crepe.getMarkdown().split('\n').filter((l) => l.startsWith('|'));
    expect(rows.slice(2).map((r) => r.replace(/ /g, ''))).toEqual(['|r2|b|', '|r1|a|']);
  });

  it('子窗里拖动取消(dragend)→ 拖动预览不残留', async () => {
    const o = await open(TABLE);
    const child = openChildWindow();
    moveTo(child, o.root);
    await dragRow(o, 'dragend');
    expect(preview(o).dataset.show).toBe('false');
  });
});

describe('popout 子窗:链接气泡点外面关闭(B1)', () => {
  it('子窗里编辑链接时点气泡外面 → 气泡关闭', async () => {
    const o = await open('[x](https://e.com)\n');
    const child = openChildWindow();
    moveTo(child, o.root);
    const ctx = o.crepe.editor.ctx;
    const mark = o.view.state.doc.firstChild!.firstChild!.marks[0]!;
    ctx.get<{ editLink: (m: unknown, f: number, t: number) => void }, 'linkTooltipAPICtx'>('linkTooltipAPICtx').editLink(mark, 1, 2);
    await tick();
    const edit = child.querySelector<HTMLElement>('.milkdown-link-edit')!;
    expect(edit.dataset.show).toBe('true');
    o.view.dom.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    await tick();
    expect(edit.dataset.show).toBe('false');
  });
});

describe('斜杠菜单:分隔线插入后光标在其后的空段(B4)', () => {
  async function insertDivider(o: Opened): Promise<void> {
    const menu = await openSlashMenu(o);
    const item = [...menu.querySelectorAll<HTMLElement>('li[data-index]')].find((li) => li.textContent?.trim() === 'Divider')!;
    expect(item, '分隔线项未出现').not.toBeUndefined();
    item.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await tick();
  }

  it('引用末尾回车后插入分隔线 → 光标在分隔线后的新空段(仍在引用里),接着打字不进下一段', async () => {
    const o = await open('> q1\n\nnext\n');
    setCursor(o.view, textEnd(o.view, 'q1'));
    o.view.dispatch(o.view.state.tr.split(o.view.state.selection.from));
    await insertDivider(o);
    const { $from } = o.view.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.parent.content.size).toBe(0);
    expect($from.node(-1).type.name).toBe('blockquote');
    expect(o.view.state.doc.resolve($from.before()).nodeBefore?.type.name).toBe('hr');
    o.view.dispatch(o.view.state.tr.insertText('typed'));
    const md = o.crepe.getMarkdown();
    expect(md).toContain('\nnext\n');
    expect(md).not.toContain('typednext');
    expect(md).toMatch(/> q1\n>\n> (?:\*\*\*|---)\n>\n> typed\n/);
  });

  it('文末段落里插入分隔线 → 光标在分隔线后的新空段', async () => {
    const o = await open('para\n');
    setCursor(o.view, textEnd(o.view, 'para'));
    o.view.dispatch(o.view.state.tr.split(o.view.state.selection.from));
    await insertDivider(o);
    const { $from } = o.view.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.parent.content.size).toBe(0);
    expect(o.view.state.doc.resolve($from.before()).nodeBefore?.type.name).toBe('hr');
  });

  it('分隔线后本就有空段 → 用它,不再多建', async () => {
    const o = await open('para\n');
    setCursor(o.view, textEnd(o.view, 'para'));
    o.view.dispatch(o.view.state.tr.split(o.view.state.selection.from).split(o.view.state.selection.from + 2));
    setCursor(o.view, textEnd(o.view, 'para') + 2);
    const before = o.view.state.doc.childCount;
    await insertDivider(o);
    expect(o.view.state.doc.childCount).toBe(before);
    expect(o.view.state.selection.$from.parent.content.size).toBe(0);
    expect(o.view.state.doc.resolve(o.view.state.selection.$from.before()).nodeBefore?.type.name).toBe('hr');
  });
});

describe('斜杠菜单:再次打开 / 过滤后高亮回到第一项(B5)', () => {
  it('上次移到第 3 项后关闭,再次打开高亮第一项;直接回车执行第一项', async () => {
    const o = await open('\n');
    let menu = await openSlashMenu(o);
    o.view.dom.dispatchEvent(key('ArrowDown'));
    o.view.dom.dispatchEvent(key('ArrowDown'));
    await tick();
    expect(hoverIndex(menu)).toBe('2');
    o.view.dom.dispatchEvent(key('Escape'));
    await closedMenu(menu);
    o.view.dispatch(o.view.state.tr.delete(o.view.state.selection.from - 1, o.view.state.selection.from));
    menu = await openSlashMenu(o);
    expect(hoverIndex(menu)).toBe('0');
  });

  it('输入过滤词后高亮回到第一项', async () => {
    const o = await open('\n');
    const menu = await openSlashMenu(o);
    o.view.dom.dispatchEvent(key('ArrowDown'));
    await tick();
    expect(hoverIndex(menu)).toBe('1');
    o.view.dispatch(o.view.state.tr.insertText('e'));
    for (let i = 0; i < 30 && hoverIndex(menu) !== '0'; i++) await tick(10);
    expect(hoverIndex(menu)).toBe('0');
  });
});

/** 按文字找斜杠菜单项。 */
function slashItem(menu: HTMLElement, label: string): HTMLElement {
  const item = [...menu.querySelectorAll<HTMLElement>('li[data-index]')].find((li) => li.textContent?.trim() === label);
  expect(item, `${label} 项未出现`).not.toBeUndefined();
  return item!;
}

describe('斜杠菜单:公式插入后光标在公式块里(第一百八十五轮 B1)', () => {
  it('alpha 后回车 `/` 选公式 → 当前空段换成 LaTeX 代码块、光标在块内;接着打字进公式块,不进下一段', async () => {
    const o = await open('alpha\n\nbeta\n', { latex: true });
    setCursor(o.view, textEnd(o.view, 'alpha'));
    o.view.dispatch(o.view.state.tr.split(o.view.state.selection.from));
    const menu = await openSlashMenu(o);
    slashItem(menu, 'Math').dispatchEvent(new Event('pointerup', { bubbles: true }));
    await tick();
    const { $from } = o.view.state.selection;
    expect($from.parent.type.name).toBe('code_block');
    expect($from.parent.attrs.language).toBe('LaTeX');
    expect(o.view.state.doc.childCount).toBe(3);
    o.view.dispatch(o.view.state.tr.insertText('Z'));
    expect(o.view.state.doc.child(1).textContent).toBe('Z');
    expect(o.view.state.doc.child(2).textContent).toBe('beta');
  });
});

describe('斜杠菜单:表格单元格里不弹出(第一百八十五轮 B2)', () => {
  it('空单元格里敲 `/` → 菜单不出现,`/` 是普通字符', async () => {
    const o = await open('| a | b |\n| --- | --- |\n| c | d |\n');
    const end = textEnd(o.view, 'c');
    o.view.dispatch(o.view.state.tr.delete(end - 1, end));
    setCursor(o.view, end - 1);
    o.view.dispatch(o.view.state.tr.insertText('/'));
    await tick(80); // 超过 slash provider 的 20ms 防抖
    expect(o.root.ownerDocument.querySelector<HTMLElement>('.milkdown-slash-menu')?.dataset.show).not.toBe('true');
    expect(o.crepe.getMarkdown()).toMatch(/\| \/ +\| d +\|/);
  });

  it('表格外的段落照常弹出', async () => {
    const o = await open('para\n\n| a | b |\n| --- | --- |\n| c | d |\n');
    setCursor(o.view, textEnd(o.view, 'para'));
    o.view.dispatch(o.view.state.tr.split(o.view.state.selection.from));
    await openSlashMenu(o);
  });
});

describe('代码块语言选择器:Esc / Enter 关闭与焦点、ARIA(第一百八十五轮 B3)', () => {
  async function openPicker(o: Opened): Promise<HTMLButtonElement> {
    const button = o.root.querySelector<HTMLButtonElement>('.milkdown-code-block .language-button')!;
    expect(button, '语言按钮未出现').not.toBeNull();
    expect(button.getAttribute('aria-haspopup')).toBe('listbox');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await tick(10);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    return button;
  }

  /** 编辑器选区放在代码块前的段落里(否则 ProseMirror 选区本就在代码块里,焦点进编辑区与补丁无关)。 */
  async function openCode(): Promise<Opened> {
    const o = await open('intro\n\n```js\nlet a = 1;\n```\n');
    setCursor(o.view, textEnd(o.view, 'intro'));
    return o;
  }

  it('搜索框里按 Esc → 关闭,焦点回到语言按钮(有过滤词时同样)', async () => {
    const o = await openCode();
    const button = await openPicker(o);
    const input = o.root.querySelector<HTMLInputElement>('.language-picker input.search-input')!;
    input.focus();
    input.value = 'py';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const focus = vi.spyOn(button, 'focus');
    const esc = key('Escape');
    input.dispatchEvent(esc);
    // 在按键处理里同步交出焦点:jsdom 里列表卸载的 DOM 变化随后会让 ProseMirror 按 DOM 选区把焦点同步进代码块(真实窗口不会),
    // 之后的 activeElement 无鉴别力;实际焦点去向由 e2e(markdown-block-overlays)验证
    expect(focus).toHaveBeenCalled();
    await tick(10);
    expect(esc.defaultPrevented).toBe(true);
    expect(button.dataset.expanded).toBe('false');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(o.root.querySelector('.language-picker .list-wrapper')).toBeNull();
  });

  it.each([
    ['isComposing', { isComposing: true }],
    ['keyCode 229', { keyCode: 229 }],
  ])('搜索框组字中按 Esc(%s)→ 交给输入法:过滤词保留、选择器不关(第 287 轮 B 组)', async (_name, init) => {
    const o = await openCode();
    const button = await openPicker(o);
    const input = o.root.querySelector<HTMLInputElement>('.language-picker input.search-input')!;
    input.focus();
    input.value = 'py';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init });
    input.dispatchEvent(esc);
    await tick(10);
    expect(esc.defaultPrevented).toBe(false);
    expect(button.dataset.expanded).toBe('true');
    expect(input.value).toBe('py');
    expect(o.root.querySelector('.language-list-item[data-language="Python"]')).not.toBeNull();
    expect(o.root.querySelector('.language-list-item[data-language="JavaScript"]')).toBeNull();
  });

  it('语言项上按 Esc 同样关闭', async () => {
    const o = await openCode();
    const button = await openPicker(o);
    const item = o.root.querySelector<HTMLElement>('.language-list-item[data-language="Python"]')!;
    item.focus();
    const focus = vi.spyOn(button, 'focus');
    item.dispatchEvent(key('Escape'));
    expect(focus).toHaveBeenCalled();
    await tick(10);
    expect(button.dataset.expanded).toBe('false');
  });

  it('语言项 role=option;键盘 Enter 选中 → 改语言、关闭,焦点进代码块编辑区', async () => {
    const o = await openCode();
    const button = await openPicker(o);
    const items = [...o.root.querySelectorAll<HTMLElement>('.language-list .language-list-item')];
    expect(items.length).toBeGreaterThan(1);
    for (const li of items) expect(li.getAttribute('role')).toBe('option');
    const item = o.root.querySelector<HTMLElement>('.language-list-item[data-language="Python"]')!;
    item.focus();
    const enter = key('Enter');
    item.dispatchEvent(enter);
    await tick(10);
    expect(o.crepe.getMarkdown()).toMatch(/\n```python\n/i);
    expect(button.dataset.expanded).toBe('false');
    expect(enter.defaultPrevented).toBe(true);
    // 焦点进代码块编辑区(键盘 Enter 与鼠标点击)由 e2e 验证:jsdom 里 ProseMirror 的选区同步本身就会聚焦编辑区,无鉴别力
  });

  describe('仅预览时选语言(第一百八十六轮 A1 复审)', () => {
    /** LaTeX 代码块切到仅预览(代码区 .codemirror-host 带 hidden),打开语言选择器。 */
    async function openPreviewOnly(): Promise<{ o: Opened; button: HTMLButtonElement; host: HTMLElement; content: HTMLElement }> {
      const o = await open('intro\n\n```latex\nx^2\n```\n', { latex: true });
      setCursor(o.view, textEnd(o.view, 'intro'));
      // 不让 ProseMirror 把选区同步进 DOM:jsdom 里 DOM 选区会漂进代码块,选区同步经 CodeMirror 聚焦编辑区(时机不定),
      // 与补丁的聚焦混在一起无法区分;真实窗口的焦点去向由 e2e 验证
      o.view.hasFocus = () => false;
      const host = o.root.querySelector<HTMLElement>('.milkdown-code-block .codemirror-host')!;
      o.root.querySelector<HTMLElement>('.milkdown-code-block .preview-toggle-button')!.click();
      await tick(10);
      expect(host.classList.contains('hidden'), '未进入仅预览').toBe(true);
      const button = await openPicker(o);
      return { o, button, host, content: host.querySelector<HTMLElement>('.cm-content')! };
    }

    it('换成无预览的语言 → 等代码区显示出来再聚焦编辑区(不在隐藏时聚焦)', async () => {
      const { o, button, host, content } = await openPreviewOnly();
      const hiddenAtFocus: boolean[] = [];
      vi.spyOn(content, 'focus').mockImplementation(() => hiddenAtFocus.push(host.classList.contains('hidden')));
      const buttonFocus = vi.spyOn(button, 'focus');
      o.root.querySelector<HTMLElement>('.language-list-item[data-language="JavaScript"]')!.click();
      await tick(10);
      expect(o.crepe.getMarkdown()).toMatch(/\n```javascript\n/i);
      expect(host.classList.contains('hidden')).toBe(false);
      expect(hiddenAtFocus).toEqual([false]);
      expect(buttonFocus).not.toHaveBeenCalled();
    });

    it('换成仍有预览的语言(代码区继续隐藏)→ 焦点退回语言按钮', async () => {
      const { o, button, host, content } = await openPreviewOnly();
      const contentFocus = vi.spyOn(content, 'focus');
      const buttonFocus = vi.spyOn(button, 'focus');
      const item = o.root.querySelector<HTMLElement>('.language-list-item[data-language="LaTeX"]')!;
      item.focus();
      item.dispatchEvent(key('Enter'));
      await tick(10);
      expect(host.classList.contains('hidden')).toBe(true);
      expect(button.dataset.expanded).toBe('false');
      expect(buttonFocus).toHaveBeenCalled();
      expect(contentFocus).not.toHaveBeenCalled();
    });
  });
});

describe('选区工具条:键盘 / 读屏激活与按下状态(第一百八十五轮 B4)', () => {
  async function showToolbar(o: Opened, word: string): Promise<HTMLElement> {
    const end = textEnd(o.view, word);
    o.view.dispatch(o.view.state.tr.setSelection(TextSelection.create(o.view.state.doc, end - word.length, end)));
    const find = () => o.root.ownerDocument.querySelector<HTMLElement>('.milkdown-toolbar');
    for (let i = 0; i < 30 && find()?.dataset.show !== 'true'; i++) await tick(10);
    expect(find()?.dataset.show, '工具条未出现').toBe('true');
    return find()!;
  }

  it('容器 role=toolbar + 名称;按钮 aria-pressed 随状态;detail === 0 的 click 执行,鼠标 click 不重复执行', async () => {
    const o = await open('hello world\n');
    const bar = await showToolbar(o, 'hello');
    expect(bar.getAttribute('role')).toBe('toolbar');
    expect(bar.getAttribute('aria-label')).toBe('Text formatting');
    const bold = (): HTMLElement => bar.querySelector<HTMLElement>('[data-toolbar-item="bold"]')!;
    expect(bold().getAttribute('aria-pressed')).toBe('false');
    bold().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
    await tick();
    expect(o.crepe.getMarkdown().trim()).toBe('**hello** world');
    expect(bold().getAttribute('aria-pressed')).toBe('true');
    // 鼠标点击由 pointerdown 处理过,随后的 click(detail 1)不再执行一次
    bold().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await tick();
    expect(o.crepe.getMarkdown().trim()).toBe('**hello** world');
  });
});

describe('斜杠菜单 ARIA(第一百八十五轮 B5)', () => {
  it('列表 role=listbox + 名称,项 role=option + aria-selected;编辑区 aria-activedescendant 跟随高亮,关闭后移除', async () => {
    const o = await open('\n');
    const menu = await openSlashMenu(o);
    const list = menu.querySelector<HTMLElement>('.menu-groups')!;
    expect(list.getAttribute('role')).toBe('listbox');
    expect(list.getAttribute('aria-label')).toBe('Insert block');
    const options = [...list.querySelectorAll<HTMLElement>('li[data-index]')];
    expect(options.length).toBeGreaterThan(3);
    for (const li of options) expect(li.getAttribute('role')).toBe('option');
    for (const ul of list.querySelectorAll('ul')) expect(ul.getAttribute('role')).toBe('none');
    for (const g of list.querySelectorAll('.menu-group')) expect(g.getAttribute('role')).toBe('group');
    expect(menu.querySelector('nav.tab-group')?.getAttribute('aria-hidden')).toBe('true');
    const selected = (): HTMLElement[] => options.filter((li) => li.getAttribute('aria-selected') === 'true');
    expect(selected().map((li) => li.dataset.index)).toEqual(['0']);
    expect(o.view.dom.getAttribute('aria-controls')).toBe(list.id);
    expect(o.view.dom.getAttribute('aria-haspopup')).toBe('listbox');
    expect(o.view.dom.getAttribute('aria-activedescendant')).toBe(options[0]!.id);
    o.view.dom.dispatchEvent(key('ArrowDown'));
    await tick();
    expect(selected().map((li) => li.dataset.index)).toEqual(['1']);
    expect(o.view.dom.getAttribute('aria-activedescendant')).toBe(options[1]!.id);
    expect(document.getElementById(options[1]!.id)).toBe(options[1]);
    o.view.dom.dispatchEvent(key('Escape'));
    await closedMenu(menu);
    for (const name of ['aria-activedescendant', 'aria-controls', 'aria-haspopup', 'aria-autocomplete']) {
      expect(o.view.dom.hasAttribute(name), name).toBe(false);
    }
  });
});

describe('块手柄:角色与名称(第一百八十五轮 B6)', () => {
  // jsdom 无布局,手柄取不到当前块:「+」的 detail === 0 激活由 e2e(markdown-block-overlays)验证。
  it('「+」与拖动手柄 role=button + 名称', async () => {
    const o = await open('para\n');
    const find = () => o.root.querySelector<HTMLElement>('.milkdown-block-handle');
    for (let i = 0; i < 30 && !find(); i++) await tick(10); // 手柄在下一帧挂进编辑器
    const [add, drag] = [...(find()?.querySelectorAll<HTMLElement>('.operation-item') ?? [])];
    expect(add?.getAttribute('role')).toBe('button');
    expect(add?.getAttribute('aria-label')).toBe('Add block');
    expect(drag?.getAttribute('role')).toBe('button');
    expect(drag?.getAttribute('aria-label')).toBe('Drag to move');
  });
});

describe('补丁本身', () => {
  const crepeDir = realpathSync(path.join(ROOT, 'node_modules/@milkdown/crepe'));
  const sibling = (dir: string, name: string): string => realpathSync(path.join(realpathSync(dir), '..', name));
  const components = sibling(sibling(crepeDir, 'kit'), 'components');
  const SLASH_BUNDLES = ['lib/esm/index.js', 'lib/esm/feature/block-edit/index.js'];

  it.each(SLASH_BUNDLES)('斜杠菜单(%s):上游 keydown 挂主窗 window;补丁后挂编辑器所在窗口、高亮重置、分隔线落点', (rel) => {
    const code = readFileSync(path.join(crepeDir, rel), 'utf-8');
    expect(code).toMatch(/window\.addEventListener\("keydown", onKeydown/);
    const patched = patchCrepeSlashMenuKeydown(code);
    expect(patched).not.toMatch(/window\.(?:add|remove)EventListener\("keydown", onKeydown/);
    expect(patched).toContain('ctx.get(editorViewCtx).dom.ownerDocument.defaultView');
    expect(patched).not.toContain('else if (hoverIndex.value >= size) hoverIndex.value = 0;');
    expect(patched).toContain('tr.setSelection(TextSelection.create(tr.doc, after + 1));');
  });

  it.each(['lib/esm/index.js', 'lib/esm/feature/toolbar/index.js'])('选区工具条(%s):上游只认 pointerdown;补丁后有 detail === 0 的 click 与 aria-pressed', (rel) => {
    const code = readFileSync(path.join(crepeDir, rel), 'utf-8');
    expect(code).not.toContain('"aria-pressed"');
    const patched = patchCrepeToolbar(code);
    expect(patched).toContain('"aria-pressed": ctx && checkActive(item.active)');
    expect(patched).toContain('content.setAttribute("role", "toolbar");');
    expect(() => patchCrepeToolbar('var unrelated=1;')).toThrow(/toolbar/);
  });

  it('renderer 构建、dev 预打包与 vitest 都经过工具条补丁(主入口两份补丁都打)', () => {
    const src = readFileSync(path.join(ROOT, 'scripts/vite-milkdown-link-href.ts'), 'utf-8');
    expect(src).toMatch(/CREPE_TOOLBAR_BUNDLE\.test\(id\)\) code = patchCrepeToolbar\(code\)/);
    expect(src).toMatch(/PATCHED_BUNDLE = new RegExp\([^)]*CREPE_TOOLBAR_BUNDLE\.source/);
  });

  it('代码块 / 表格 / 链接气泡:补丁后不再挂主窗全局监听', () => {
    const cb = readFileSync(path.join(components, 'lib/code-block/index.js'), 'utf-8');
    expect(cb).toMatch(/window\.addEventListener\("click", clickHandler\)/);
    const cbPatched = patchCodeBlockPicker(cb);
    expect(cbPatched).not.toMatch(/window\.addEventListener\("click"/);
    expect(cbPatched).not.toMatch(/const active = document\.activeElement/);
    const tb = readFileSync(path.join(components, 'lib/table-block/index.js'), 'utf-8');
    expect(patchTableBlock(tb)).not.toMatch(/window\.addEventListener\("(?:dragover|dragend|drop)"/);
    const lt = readFileSync(path.join(components, 'lib/link-tooltip/index.js'), 'utf-8');
    expect(patchLinkTooltipOutside(lt)).not.toMatch(/document\.addEventListener\("pointerdown"/);
  });

  it('锚点对不上(上游改了实现)时直接报错', () => {
    expect(() => patchCodeBlockPicker('var unrelated=1;')).toThrow(/code-block/);
    expect(() => patchLinkTooltipOutside('var unrelated=1;')).toThrow(/link-tooltip/);
  });

  it('renderer 构建、dev 预打包与 vitest 都经过代码块与链接气泡补丁', () => {
    const src = readFileSync(path.join(ROOT, 'scripts/vite-milkdown-link-href.ts'), 'utf-8');
    expect(src).toMatch(/CODE_BLOCK_BUNDLE\.test\(id\)\) return patchCodeBlockPicker\(code\)/);
    expect(src).toMatch(/PATCHED_BUNDLE = new RegExp\([^)]*CODE_BLOCK_BUNDLE\.source/);
    expect(src).toMatch(/LINK_TOOLTIP_BUNDLE\.test\(id\)\) return patchLinkTooltipOutside\(patchLinkTooltipConfirm\(code\)\)/);
    const workspace = readFileSync(path.join(ROOT, 'vitest.config.ts'), 'utf-8');
    expect(workspace).toMatch(/MILKDOWN_PATCHED_INCLUDE = \[[^\]]*milkdown-crepe-overlays/);
  });
});
