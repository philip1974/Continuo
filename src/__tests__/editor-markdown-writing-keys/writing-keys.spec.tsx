// @vitest-environment jsdom
// 真实 Crepe(不 mock):Markdown 编辑模式的写作按键 —— 选中文字粘贴 URL 成链接、⌘K / Ctrl+K 打开链接框、表格 Tab / ⇧Tab
//(第四十七轮审计 B7 / B9)。见同目录 README.md。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { splitBlock } from '@milkdown/kit/prose/commands';
import { undo } from '@milkdown/kit/prose/history';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { markdownWritingKeys, pastedUrl } from '../../panels/Editor/milkdown-writing-keys';
import { configureMarkdownStyle } from '../../panels/Editor/milkdown-markdown-style';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';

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

beforeAll(() => {
  // jsdom 没有布局:Crepe 浮层 / 虚拟光标定位要用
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
  configureMarkdownStyle(crepe, markdown);
  crepe.editor.use(markdownWritingKeys);
  if (readonly) crepe.setReadonly(true);
  editors.push(crepe);
  await crepe.create();
  return { crepe, view: crepe.editor.ctx.get<EditorView, 'editorView'>('editorView') };
}

afterEach(async () => {
  cleanup();
  instances.length = 0;
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

function posOf(view: EditorView, needle: string): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes(needle)) pos = p + node.text!.indexOf(needle);
  });
  if (pos < 0) throw new Error(`找不到 ${needle}`);
  return pos;
}

function select(view: EditorView, from: number, to = from): void {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
}

function selectText(view: EditorView, needle: string): void {
  const from = posOf(view, needle);
  select(view, from, from + needle.length);
}

function press(view: EditorView, init: KeyboardEventInit): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  view.dom.dispatchEvent(e);
  return e;
}

/** 逐字键入(经 handleTextInput:输入规则照常触发;否则同 ProseMirror 默认的 insertText)。 */
function type(view: EditorView, text: string): void {
  for (const ch of text) {
    const { from, to } = view.state.selection;
    if (!view.someProp('handleTextInput', (f) => f(view, from, to, ch, () => view.state.tr.insertText(ch, from, to))))
      view.dispatch(view.state.tr.insertText(ch, from, to));
  }
}

function paste(view: EditorView, text: string): Event {
  const e = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  e.clipboardData = { files: [], types: ['text/plain'], getData: (t: string) => (t === 'text/plain' ? text : '') };
  view.dom.focus(); // 真实粘贴时编辑区有焦点(无焦点的粘贴不作用于文档,见 editor-clipboard)
  view.dom.dispatchEvent(e);
  return e;
}

function linkEditor(): { shown: boolean; value: string | undefined } {
  const el = document.querySelector('.milkdown-link-edit');
  return { shown: el?.getAttribute('data-show') === 'true', value: el?.querySelector('input')?.value };
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

describe('选中文字后粘贴 URL', () => {
  it('给选区加链接,选中的文字保留', async () => {
    const { crepe, view } = await open('See the documentation please\n');
    selectText(view, 'documentation');
    paste(view, '  https://example.com/docs\n');
    expect(crepe.getMarkdown()).toBe('See the [documentation](https://example.com/docs) please\n');
  });

  it('粘贴后光标在链接末尾,接着输入的文字不替换链接文字、也不并进链接(第四十八轮审计 A6)', async () => {
    const { crepe, view } = await open('See the documentation please\n');
    selectText(view, 'documentation');
    paste(view, 'https://example.com/docs');
    expect(view.state.selection.empty).toBe(true);
    view.dispatch(view.state.tr.insertText('X'));
    expect(crepe.getMarkdown()).toBe('See the [documentation](https://example.com/docs)X please\n');
  });

  it('没有选区、粘贴的不是单个 URL、或在行内代码里 → 照常粘贴(替换选区 / 插入文字)', async () => {
    const { crepe, view } = await open('See the documentation please and `code here`\n');
    selectText(view, 'documentation');
    paste(view, 'not a url');
    expect(crepe.getMarkdown()).toContain('See the not a url please');
    selectText(view, 'code');
    paste(view, 'https://example.com');
    expect(crepe.getMarkdown()).not.toContain('](https://example.com)');
  });

  it('识别规则:http(s) / ftp / file 地址与 mailto,中间不得有空白', () => {
    expect(pastedUrl('https://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c');
    expect(pastedUrl(' mailto:me@example.com ')).toBe('mailto:me@example.com');
    expect(pastedUrl('file:///tmp/a.md')).toBe('file:///tmp/a.md');
    expect(pastedUrl('https://a.com b')).toBeNull();
    expect(pastedUrl('example.com')).toBeNull();
    expect(pastedUrl('javascript:alert(1)')).toBeNull();
  });

  it('只读预览里不处理', async () => {
    const { crepe, view } = await open('See the documentation please\n', true);
    selectText(view, 'documentation');
    paste(view, 'https://example.com/docs');
    expect(crepe.getMarkdown()).toBe('See the documentation please\n');
  });
});

describe('⌘K / Ctrl+K 打开链接框', () => {
  it('有选区 → 链接框打开,确认后选区成链接;按键不再交给全局快捷键', async () => {
    const { crepe, view } = await open('See the documentation please\n');
    selectText(view, 'documentation');
    // jsdom 的 navigator.platform 非 mac:Mod = Ctrl(mac 上是 ⌘,由 e2e 覆盖)
    press(view, { key: 'k', ctrlKey: true });
    await flush();
    expect(linkEditor().shown).toBe(true);
    expect(linkEditor().value).toBe('');
    const input = document.querySelector<HTMLInputElement>('.milkdown-link-edit input')!;
    await act(async () => {
      input.value = 'https://example.com/docs';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(crepe.getMarkdown()).toBe('See the [documentation](https://example.com/docs) please\n');
    // 确认后光标收到链接末尾:接着输入不替换链接文字、不并进链接(第四十八轮审计 A6)
    expect(view.state.selection.empty).toBe(true);
    view.dispatch(view.state.tr.insertText('X'));
    expect(crepe.getMarkdown()).toBe('See the [documentation](https://example.com/docs)X please\n');
  });

  it('没有选区 → 确认后插入地址作链接文字,接着输入的文字不并进链接', async () => {
    const { crepe, view } = await open('Go now\n');
    select(view, posOf(view, 'now'));
    press(view, { key: 'k', ctrlKey: true });
    await flush();
    const input = document.querySelector<HTMLInputElement>('.milkdown-link-edit input')!;
    await act(async () => {
      input.value = 'https://a.com';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    view.dispatch(view.state.tr.insertText(' '));
    // 原文件没有自动链接:与地址同文的链接裸写(GFM 自动链接文字,同纯文本里打的写法)
    expect(crepe.getMarkdown()).toBe('Go https://a.com now\n');
  });

  it('光标在已有链接里 → 编辑该链接(框里是原地址,范围是整个链接)', async () => {
    const { view } = await open('Go [home page](https://a.com) now\n');
    select(view, posOf(view, 'home') + 2);
    press(view, { key: 'k', ctrlKey: true });
    await flush();
    expect(linkEditor()).toEqual({ shown: true, value: 'https://a.com' });
    expect(view.state.selection.from).toBe(posOf(view, 'home page'));
    expect(view.state.selection.to).toBe(posOf(view, 'home page') + 'home page'.length);
  });

  it('按键被编辑器处理(preventDefault);只读预览里不处理', async () => {
    const a = await open('text\n');
    select(a.view, 2);
    expect(press(a.view, { key: 'k', ctrlKey: true }).defaultPrevented).toBe(true);
    const b = await open('text\n', true);
    select(b.view, 2);
    expect(press(b.view, { key: 'k', ctrlKey: true }).defaultPrevented).toBe(false);
  });
});

const TABLE = '| a | b |\n| - | - |\n| c | d |\n';

describe('表格里 Tab / ⇧Tab', () => {
  it('最后一格 Tab → 末尾加一行并进入其首格(不在格内插空格)', async () => {
    const { crepe, view } = await open(TABLE);
    select(view, posOf(view, 'd') + 1);
    expect(press(view, { key: 'Tab' }).defaultPrevented).toBe(true);
    view.dispatch(view.state.tr.insertText('X'));
    expect(crepe.getMarkdown()).toBe('| a | b |\n| - | - |\n| c | d |\n| X |   |\n');
  });

  it('其余格 Tab → 下一格(选中格内文字);⇧Tab → 上一格;首格 ⇧Tab 不动', async () => {
    const { crepe, view } = await open(TABLE);
    select(view, posOf(view, 'a') + 1);
    press(view, { key: 'Tab' });
    view.dispatch(view.state.tr.insertText('1'));
    press(view, { key: 'Tab', shiftKey: true });
    view.dispatch(view.state.tr.insertText('2'));
    const before = view.state.selection.from;
    expect(press(view, { key: 'Tab', shiftKey: true }).defaultPrevented).toBe(true);
    expect(view.state.selection.from).toBe(before);
    expect(crepe.getMarkdown()).toBe('| 2 | 1 |\n| - | - |\n| c | d |\n');
  });

  it('表格外的 Tab 照旧交给缩进 / 列表', async () => {
    const { crepe, view } = await open('- one\n- two\n');
    select(view, posOf(view, 'two'));
    press(view, { key: 'Tab' });
    expect(crepe.getMarkdown()).toBe('- one\n  - two\n');
  });

  // 第七十三轮审计 A6:段落里 ⇧Tab 不再把焦点移出编辑区(与 Tab 对称吞掉;离开编辑区用 F6 / ⇧F6)
  it('表格、列表之外的 ⇧Tab 被吞掉(不移走焦点、不改文档);列表项里 ⇧Tab 反缩进', async () => {
    const { crepe, view } = await open('para one\n');
    select(view, posOf(view, 'one'));
    const before = view.state.doc;
    expect(press(view, { key: 'Tab', shiftKey: true }).defaultPrevented).toBe(true);
    expect(view.state.doc).toBe(before);
    expect(press(view, { key: 'Tab' }).defaultPrevented).toBe(true);
    expect(crepe.getMarkdown()).toBe('para one\n');
    const b = await open('- one\n  - two\n');
    select(b.view, posOf(b.view, 'two'));
    expect(press(b.view, { key: 'Tab', shiftKey: true }).defaultPrevented).toBe(true);
    expect(b.crepe.getMarkdown()).toBe('- one\n- two\n');
  });
});

// 第五十二轮审计 A2:在空格前回车拆段 → 新段段首空白去掉(不保存成 `&#x20;tail`)
describe('回车拆段:新段段首空白', () => {
  /** 光标放在 needle 之后按回车(真实按键,经 Milkdown 的段落 / 列表项 / 引用拆分)。 */
  function enterAfter(view: EditorView, needle: string): void {
    select(view, posOf(view, needle) + needle.length);
    press(view, { key: 'Enter' });
  }

  it('段落:空格前回车 → 新段不以空格开头,保存不出现 `&#x20;`;一次撤销回到原样', async () => {
    const md = 'Para with *em* BETA tail\n';
    const { crepe, view } = await open(md);
    enterAfter(view, 'BETA');
    expect(view.state.doc.child(1).textContent).toBe('tail');
    expect(view.state.selection.$from.parentOffset).toBe(0);
    expect(crepe.getMarkdown()).toBe('Para with *em* BETA\n\ntail\n');
    view.dispatch(view.state.tr.insertText('X'));
    expect(crepe.getMarkdown()).toBe('Para with *em* BETA\n\nXtail\n');
    undo(view.state, view.dispatch);
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown()).toBe(md);
    // 多个空格 / 制表符一并去掉
    const b = await open('a  \t  b\n');
    enterAfter(b.view, 'a');
    expect(b.crepe.getMarkdown()).toBe('a\n\nb\n');
  });

  it('列表项、引用块里拆段同样去掉', async () => {
    const a = await open('- item one two\n');
    enterAfter(a.view, 'one');
    expect(a.crepe.getMarkdown()).toBe('- item one\n- two\n');
    const b = await open('> quote x y\n');
    enterAfter(b.view, 'x');
    expect(b.crepe.getMarkdown()).toBe('> quote x\n>\n> y\n');
  });

  it('空格后回车:前一段段尾空格照旧(Markdown 段尾空白不显示);全角空格不是 Markdown 空白,保留;代码块里不动', async () => {
    const a = await open('Para BETA tail\n');
    enterAfter(a.view, 'BETA ');
    expect(a.view.state.doc.child(1).textContent).toBe('tail');
    const b = await open('中文\u3000后面\n');
    enterAfter(b.view, '中文');
    expect(b.view.state.doc.child(1).textContent).toBe('\u3000后面');
    expect(b.crepe.getMarkdown()).toBe('中文\n\n\u3000后面\n');
    const c = await open('```\nab  cd\n```\n');
    enterAfter(c.view, 'ab');
    expect(c.crepe.getMarkdown()).toBe('```\nab\n  cd\n```\n');
  });
});

// 第五十三轮审计 4:拆点落在行内代码里 → 空格是代码内容,不删;强调 / 链接 / 删除线里的段首空格保存后被 CommonMark 丢弃 → 照删
describe('回车拆段:新段段首是行内代码 / 强调 / 链接', () => {
  function enterAfter(view: EditorView, needle: string): void {
    select(view, posOf(view, needle) + needle.length);
    press(view, { key: 'Enter' });
  }

  it('行内代码里空格前回车 → 代码内容不变(保存 `` ` de` ``,重新打开仍是「 de」)', async () => {
    const a = await open('Para `co de` x\n');
    enterAfter(a.view, 'co');
    expect(a.view.state.doc.child(1).textContent).toBe(' de x');
    const saved = a.crepe.getMarkdown();
    expect(saved).toBe('Para `co`\n\n` de` x\n');
    const b = await open(saved);
    expect(b.view.state.doc.child(1).textContent).toBe(' de x');
    // 强调里套行内代码:同样按代码内容保留
    const c = await open('Para *em `co de`* x\n');
    enterAfter(c.view, 'co');
    expect(c.view.state.doc.child(1).textContent).toBe(' de x');
  });

  it('强调 / 加粗 / 链接 / 删除线里空格前回车 → 段首空格照删(否则保存成段首空格、重新打开就没了)', async () => {
    for (const [md, needle, out] of [
      ['Para *em ph* x\n', 'em', 'Para *em*\n\n*ph* x\n'],
      ['Para **st ro** x\n', 'st', 'Para **st**\n\n**ro** x\n'],
      ['Para [li nk](https://a.com) x\n', 'li', 'Para [li](https://a.com)\n\n[nk](https://a.com) x\n'],
      ['Para ~~de l~~ x\n', 'de', 'Para ~~de~~\n\n~~l~~ x\n'],
    ] as const) {
      const { crepe, view } = await open(md);
      enterAfter(view, needle);
      expect(view.state.doc.child(1).textContent.startsWith(' ')).toBe(false);
      expect(crepe.getMarkdown()).toBe(out);
    }
  });
});

// 第九十二轮审计 A 组 3:选区从标题开头跨进含表格的列表项按回车,prosemirror-commands splitBlock 抛 RangeError、按键无反应
// 第一百三十五轮审计 B2:prosemirror-schema-list splitListItem 拆出的新项复制原项属性(含 checked),已勾选的任务项回车得到
// 已勾选的新项。Typora / Obsidian / GitHub 新项未勾选(Milkdown#2499)。
describe('回车拆任务项:新项未勾选', () => {
  function enterAt(view: EditorView, pos: number): void {
    select(view, pos);
    press(view, { key: 'Enter' });
  }

  it('已勾选项末尾回车 → 新项未勾选;原项仍勾选;一次撤销回到原样', async () => {
    const md = '- [x] done\n';
    const { crepe, view } = await open(md);
    enterAt(view, posOf(view, 'done') + 4);
    view.dispatch(view.state.tr.insertText('fresh'));
    expect(crepe.getMarkdown()).toBe('- [x] done\n- [ ] fresh\n');
    undo(view.state, view.dispatch);
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown()).toBe(md);
  });

  it('已勾选项中间回车 → 拆出的后半是未勾选的新项', async () => {
    const { crepe, view } = await open('- [x] done more\n');
    enterAt(view, posOf(view, ' more'));
    expect(crepe.getMarkdown()).toBe('- [x] done\n- [ ] more\n');
  });

  it('已勾选项开头回车 → 上方新空项未勾选,原项(带文字)仍勾选', async () => {
    const { view } = await open('- [x] done\n');
    enterAt(view, posOf(view, 'done'));
    const list = view.state.doc.firstChild!;
    expect(list.childCount).toBe(2);
    expect([list.child(0).attrs.checked, list.child(0).textContent]).toEqual([false, '']);
    expect([list.child(1).attrs.checked, list.child(1).textContent]).toEqual([true, 'done']);
  });

  it('嵌套的空任务项回车移到外层 → 新项未勾选(不沿用外层项的勾选)', async () => {
    const { view } = await open('- [x] outer\n  - [ ] inner\n');
    enterAt(view, posOf(view, 'inner') + 5);
    press(view, { key: 'Enter' });
    const list = view.state.doc.firstChild!;
    expect(list.childCount).toBe(2);
    expect(list.child(0).attrs.checked).toBe(true);
    expect(list.child(1).attrs.checked).toBe(false);
  });

  it('未勾选项照旧未勾选;非任务项拆出的仍是非任务项', async () => {
    const a = await open('- [ ] todo\n');
    enterAt(a.view, posOf(a.view, 'todo') + 4);
    a.view.dispatch(a.view.state.tr.insertText('next'));
    expect(a.crepe.getMarkdown()).toBe('- [ ] todo\n- [ ] next\n');
    const b = await open('- plain\n');
    enterAt(b.view, posOf(b.view, 'plain') + 5);
    b.view.dispatch(b.view.state.tr.insertText('next'));
    expect(b.crepe.getMarkdown()).toBe('- plain\n- next\n');
  });

  it('选区跨块、先删选区再回车拆出的任务项同样未勾选(光标在项首:上方新空项未勾选,带文字的原项仍勾选)', async () => {
    const { view } = await open('# T\n\n- [x] done\n');
    select(view, posOf(view, 'T'), posOf(view, 'done') + 2);
    press(view, { key: 'Enter' });
    const list = view.state.doc.firstChild!;
    expect(list.type.name).toBe('bullet_list');
    expect([list.child(0).attrs.checked, list.child(0).textContent]).toEqual([false, '']);
    expect([list.child(1).attrs.checked, list.child(1).textContent]).toEqual([true, 'ne']);
  });
});

describe('回车:选区跨块时 splitBlock 会抛错', () => {
  it('先删掉选区再回车,不抛错;一次撤销回到原样', async () => {
    const md = '# T\n\n- item\n\n  | x | y |\n  | - | - |\n  | 1 | 2 |\n\nafter\n';
    const { crepe, view } = await open(md);
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent): void => {
      e.preventDefault();
      errors.push(e.error);
    };
    window.addEventListener('error', onError);
    try {
      select(view, posOf(view, 'T'), posOf(view, 'item') + 'item'.length);
      press(view, { key: 'Enter' });
    } finally {
      window.removeEventListener('error', onError);
    }
    expect(errors).toEqual([]);
    const out = crepe.getMarkdown();
    expect(out).not.toContain('# T');
    expect(out).not.toContain('item');
    expect(out).toContain('| x | y |');
    expect(view.state.selection.empty).toBe(true);
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown()).toBe(md);
  });

  // 第九十三轮审计 A 组 2:删除与回车分两次派发,两处改动不相邻(删空的列表项被回车移出列表,改动不挨着删除处)时
  // prosemirror-history 分成两组,第一次 ⌘Z 只撤掉回车
  it('删除与回车的改动不相邻也一次撤销回到原样;结果同「先删选区、再回车」', async () => {
    const md = '- item one\n- item two\n  - nested three\n\n## Sub **bold**\n';
    const { crepe, view } = await open(md);
    // 从第二项开头选到子项末尾:splitBlock 会抛错
    const [from, to] = [posOf(view, 'item two'), posOf(view, 'nested three') + 'nested three'.length];
    select(view, from, to);
    expect(() => splitBlock(view.state)).toThrow();
    press(view, { key: 'Enter' });
    const after = view.state.doc;
    expect(crepe.getMarkdown()).toBe('- item one\n\n## Sub **bold**\n');
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown()).toBe(md);
    select(view, from, to);
    view.dispatch(view.state.tr.deleteSelection());
    press(view, { key: 'Enter' });
    expect(view.state.doc.eq(after)).toBe(true);
  });

  it('模糊测试:随机跨块选区回车 —— 不抛错,一次撤销回到原文档;splitBlock 会抛错时结果同「先删选区、再回车」', async () => {
    const BLOCKS = [
      '# Title here',
      '## Sub **bold**',
      'Para *em* text',
      '- item one\n- item two\n  - nested three',
      '1. first\n2. second',
      '- [ ] task a\n- [x] task b',
      '> quote one\n>\n> quote two',
      '- item\n\n  | x | y |\n  | - | - |\n  | 1 | 2 |',
      '| h1 | h2 |\n| --- | --- |\n| a | b |',
      '```js\nconst a = 1;\n```',
    ];
    let s = Number(process.env.FUZZ_SEED ?? 93) >>> 0 || 1;
    const r = (): number => {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >> 17;
      s ^= s << 5;
      s >>>= 0;
      return s / 4294967296;
    };
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent): void => {
      e.preventDefault();
      errors.push(e.error);
    };
    let thrown = 0;
    window.addEventListener('error', onError);
    try {
      for (let round = 0; round < Number(process.env.FUZZ_N ?? 300); round += 1) {
        const md = Array.from({ length: 2 + Math.floor(r() * 3) }, () => BLOCKS[Math.floor(r() * BLOCKS.length)]!).join('\n\n') + '\n';
        const { crepe, view } = await open(md);
        const original = view.state.doc;
        const saved = crepe.getMarkdown();
        // 文字块里的位置;一半从块首选起(splitBlock 抛错多在选区从块首开始时)
        const texts: number[] = [];
        const starts: number[] = [];
        original.descendants((n, p) => {
          if (!n.isTextblock || n.type.spec.code) return;
          starts.push(p + 1);
          for (let i = 0; i <= n.content.size; i += 1) texts.push(p + 1 + i);
        });
        if (texts.length === 0) continue;
        const pool = r() < 0.5 ? starts : texts;
        const a = pool[Math.floor(r() * pool.length)]!;
        const b = texts[Math.floor(r() * texts.length)]!;
        const [from, to] = [Math.min(a, b), Math.max(a, b)];
        if (original.resolve(from).sameParent(original.resolve(to))) continue;
        const label = `round=${round} sel=${from}-${to}\n${JSON.stringify(md)}`;
        select(view, from, to);
        let throws = false;
        try {
          splitBlock(view.state);
        } catch {
          throws = true;
        }
        press(view, { key: 'Enter' });
        expect(errors, label).toEqual([]);
        const after = view.state.doc;
        undo(view.state, view.dispatch);
        expect(crepe.getMarkdown(), `一次撤销没回到原样\n${label}`).toBe(saved);
        if (!throws) continue;
        thrown += 1;
        select(view, from, to);
        view.dispatch(view.state.tr.deleteSelection());
        press(view, { key: 'Enter' });
        expect(view.state.doc.eq(after), `结果与「先删选区、再回车」不同\n${label}`).toBe(true);
      }
    } finally {
      window.removeEventListener('error', onError);
    }
    expect(thrown).toBeGreaterThan(0); // 确实覆盖到 splitBlock 会抛错的情形
  }, 120_000);

  it('splitBlock 不抛错的跨块选区照旧(删选区后在落点拆开)', async () => {
    const { crepe, view } = await open('alpha beta\n\ngamma delta\n');
    select(view, posOf(view, 'beta'), posOf(view, 'gamma') + 'gamma'.length);
    press(view, { key: 'Enter' });
    expect(crepe.getMarkdown()).toBe('alpha\n\ndelta\n'); // 段尾空白不写(本就被解析器去掉)
  });
});

// 第 214 轮 B3:Milkdown core 把 Backspace 换成 joinTextblockBackward,没有 ProseMirror joinBackward 的「提升」分支
describe('引用首段段首退格:去掉引用(lift),不并进上一块', () => {
  it('上一块是段落 → 引用首段成为普通段落;一次撤销回到原样', async () => {
    const md = 'para\n\n> quoted\n';
    const { crepe, view } = await open(md);
    select(view, posOf(view, 'quoted'));
    expect(press(view, { key: 'Backspace' }).defaultPrevented).toBe(true);
    expect(crepe.getMarkdown()).toBe('para\n\nquoted\n');
    expect(view.state.selection.$from.parent.textContent).toBe('quoted');
    expect(view.state.selection.$from.parentOffset).toBe(0);
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown()).toBe(md);
  });

  it('文首引用 → 去掉引用;多段引用只提升首段,其余仍在引用里;嵌套引用提升一层', async () => {
    const a = await open('> quoted\n');
    select(a.view, posOf(a.view, 'quoted'));
    press(a.view, { key: 'Backspace' });
    expect(a.crepe.getMarkdown()).toBe('quoted\n');
    const b = await open('> one\n>\n> two\n');
    select(b.view, posOf(b.view, 'one'));
    press(b.view, { key: 'Backspace' });
    expect(b.crepe.getMarkdown()).toBe('one\n\n> two\n');
    const c = await open('> > deep\n');
    select(c.view, posOf(c.view, 'deep'));
    press(c.view, { key: 'Backspace' });
    expect(c.crepe.getMarkdown()).toBe('> deep\n');
  });

  // 第 215 轮 A1-4:ProseMirror joinBackward 在上一块也是引用时先合并两个引用(joinMaybeClear),不提升
  it('上一块也是引用 → 两个引用合并成一个(ProseMirror joinBackward),不提升;一次撤销回到原样', async () => {
    const md = '> a\n\n> b\n';
    const { crepe, view } = await open(md);
    select(view, posOf(view, 'b'));
    expect(press(view, { key: 'Backspace' }).defaultPrevented).toBe(true);
    expect(crepe.getMarkdown()).toBe('> a\n>\n> b\n');
    expect(view.state.doc.firstChild!.childCount).toBe(2);
    expect(view.state.selection.$from.parent.textContent).toBe('b');
    expect(view.state.selection.$from.parentOffset).toBe(0);
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown()).toBe(md);
    // 嵌套:内层引用的上一块是同层引用 → 合并;外层引用之前是段落 → 仍只提升一层
    const n = await open('> > x\n>\n> > y\n');
    expect(n.view.state.doc.firstChild!.childCount).toBe(2);
    select(n.view, posOf(n.view, 'y'));
    press(n.view, { key: 'Backspace' });
    expect(n.view.state.doc.firstChild!.childCount).toBe(1);
    expect(n.view.state.doc.firstChild!.firstChild!.childCount).toBe(2);
  });

  // 第 216 轮 A1-1:切点前是引用、切点后不是引用(引用在脚注定义里)→ 照常提升,不把整个脚注定义并进上一个引用
  it('切点后不是引用(脚注定义里的引用,上一块是引用)→ 只提升,脚注定义保持', async () => {
    const { crepe, view } = await open('> a\n\n[^1]: > note\n\nref[^1]\n');
    const types = (): string[] => {
      const out: string[] = [];
      view.state.doc.forEach((n) => out.push(n.type.name));
      return out;
    };
    const before = types();
    select(view, posOf(view, 'note'));
    press(view, { key: 'Backspace' });
    expect(types()).toEqual(before);
    expect(crepe.getMarkdown()).toBe('> a\n\n[^1]: note\n\nref[^1]\n');
  });

  it('其它情形照旧:引用非首段段首并进上一段;段中退格删字;列表项首段段首照旧提升列表项;引用里的标题先降级', async () => {
    const a = await open('> one\n>\n> two\n');
    select(a.view, posOf(a.view, 'two'));
    press(a.view, { key: 'Backspace' });
    expect(a.crepe.getMarkdown()).toBe('> onetwo\n');
    const b = await open('- item\n');
    select(b.view, posOf(b.view, 'item'));
    press(b.view, { key: 'Backspace' });
    expect(b.crepe.getMarkdown()).toBe('item\n');
    const c = await open('> ## head\n');
    select(c.view, posOf(c.view, 'head'));
    press(c.view, { key: 'Backspace' });
    expect(c.crepe.getMarkdown()).toBe('> # head\n');
  });

  it('刚由输入规则(`> `)变成引用 → 退格撤销输入规则(恢复 `> ` 文字),不提升', async () => {
    // 引用后面还有块(在文末时 trailing 插件补空段落,输入规则的可撤销状态随之清掉,core 的 undoInputRule 本就不生效)
    const { view } = await open('x\n\nz\n');
    select(view, posOf(view, 'x') + 1);
    press(view, { key: 'Enter' });
    for (const ch of ['>', ' ']) {
      const { from, to } = view.state.selection;
      if (!view.someProp('handleTextInput', (f) => f(view, from, to, ch, () => view.state.tr.insertText(ch, from, to))))
        view.dispatch(view.state.tr.insertText(ch, from, to));
    }
    expect(view.state.selection.$from.node(-1).type.name).toBe('blockquote');
    press(view, { key: 'Backspace' });
    expect(view.state.selection.$from.node(-1).type.name).toBe('doc');
    expect(view.state.selection.$from.parent.textContent).toBe('> ');
  });
});

// 第 336 轮 B1:块级输入规则后紧接退格 → 撤销输入规则、恢复原字符(Milkdown 的标题降级 / 列表项提升键位排在 core 的
// undoInputRule 之前;文末 trailing 插件补空段落曾清掉可撤销状态)
describe('块级输入规则后紧接退格 → 恢复原字符', () => {
  /** `start` 末尾回车起新空块,键入 `rule`,退格,再键入 k;返回光标所在块的类型名、外层类型名与文字。 */
  async function run(md: string, start: string, rule: string): Promise<{ block: string; outer: string; text: string; crepe: Crepe }> {
    const { crepe, view } = await open(md);
    select(view, posOf(view, start) + start.length);
    press(view, { key: 'Enter' });
    type(view, rule);
    expect(view.state.selection.$from.parent.textContent).toBe(''); // 规则已生效
    expect(press(view, { key: 'Backspace' }).defaultPrevented).toBe(true);
    type(view, 'k');
    const { $from } = view.state.selection;
    return { block: $from.parent.type.name, outer: $from.node(-1).type.name, text: $from.parent.textContent, crepe };
  }

  it.each([
    ['## ', '## k'],
    ['# ', '# k'],
    ['- ', '- k'],
    ['1. ', '1. k'],
    ['> ', '> k'],
  ])('文中 `%s` 退格 → 段落「%s」', async (rule, text) => {
    expect(await run('xa\n\nzz\n', 'xa', rule)).toMatchObject({ block: 'paragraph', outer: 'doc', text });
  });

  it.each([['## '], ['- '], ['> ']])('文末 `%s` 退格同样恢复(trailing 补的空段落不清可撤销状态)', async (rule) => {
    const r = await run('xa\n', 'xa', rule);
    expect(r).toMatchObject({ block: 'paragraph', outer: 'doc', text: `${rule}k` });
    expect(r.crepe.getMarkdown()).not.toContain('\n\nk');
  });

  it('列表第二项 `[ ] ` 退格 → 仍是该列表项,文字「[ ] k」,不并进上一项', async () => {
    const r = await run('- xa\n\nzz\n', 'xa', '[ ] ');
    expect(r).toMatchObject({ block: 'paragraph', outer: 'list_item', text: '[ ] k' });
    expect(r.crepe.getMarkdown()).not.toContain('xa\n\n  k');
  });
});

// 第 336 轮 B2:`[文字](地址)` 链接边界处接着键入不并进链接(prosemirror-schema-basic / Obsidian / Typora 的链接不 inclusive);
// 自动链接(文字 = 地址)仍随文字延长(见 editor-markdown-autolink-edit)
describe('链接边界处键入', () => {
  it('链接末尾(后面还有文字)键入 → 不并进链接', async () => {
    const { crepe, view } = await open('see [lnk](https://u.com) end\n');
    select(view, posOf(view, 'lnk') + 3);
    type(view, 'X');
    expect(crepe.getMarkdown()).toBe('see [lnk](https://u.com)X end\n');
  });

  it('段末链接后键入 → 不并进链接', async () => {
    const { crepe, view } = await open('see [lnk](https://u.com)\n');
    select(view, posOf(view, 'lnk') + 3);
    type(view, ' more');
    expect(crepe.getMarkdown()).toBe('see [lnk](https://u.com) more\n');
  });

  it('链接文字中间键入仍在链接里;自动链接末尾键入地址随之延长', async () => {
    const a = await open('see [lnk](https://u.com) end\n');
    select(a.view, posOf(a.view, 'lnk') + 2);
    type(a.view, 'X');
    expect(a.crepe.getMarkdown()).toBe('see [lnXk](https://u.com) end\n');
    const b = await open('see https://u.com end\n');
    select(b.view, posOf(b.view, 'https://u.com') + 'https://u.com'.length);
    type(b.view, '/p');
    expect(b.crepe.getMarkdown()).toBe('see https://u.com/p end\n');
  });
});

describe('MilkdownEditor 接上了写作按键', () => {
  async function waitMounted(): Promise<Crepe> {
    for (let i = 0; i < 100; i++) {
      const crepe = instances.at(-1);
      try {
        if (crepe && crepe.editor.ctx.get<{ state?: unknown }, 'editorView'>('editorView').state) {
          await flush();
          return crepe;
        }
      } catch {
        /* 尚未就绪 */
      }
      await flush();
    }
    throw new Error('Crepe 未挂载');
  }

  // 第 336 轮 B1:列表项节点视图挂载后下一帧把选区原样再设一次,曾清掉输入规则的可撤销状态
  it.each([['1. '], ['- ']])('`%s` 转列表、等节点视图挂载完再退格 → 仍恢复原字符', async (rule) => {
    render(<MilkdownEditor tabId="/t.md" defaultValue={'xa\n\nzz\n'} />);
    const crepe = await waitMounted();
    const view = crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');
    select(view, posOf(view, 'xa') + 2);
    press(view, { key: 'Enter' });
    type(view, rule);
    expect(view.state.selection.$from.node(-1).type.name).toBe('list_item');
    await flush();
    press(view, { key: 'Backspace' });
    type(view, 'k');
    expect(view.state.selection.$from.node(-1).type.name).toBe('doc');
    expect(view.state.selection.$from.parent.textContent).toBe(`${rule}k`);
  });

  it('表格末格 Tab 加行、选中文字粘贴 URL 成链接', async () => {
    render(<MilkdownEditor tabId="/t.md" defaultValue={`${TABLE}\nSee docs here\n`} />);
    const crepe = await waitMounted();
    const view = crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');
    select(view, posOf(view, 'd') + 1);
    press(view, { key: 'Tab' });
    selectText(view, 'docs');
    paste(view, 'https://example.com');
    expect(crepe.getMarkdown()).toBe('| a | b |\n| - | - |\n| c | d |\n|   |   |\n\nSee [docs](https://example.com) here\n');
  });
});
