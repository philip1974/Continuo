// @vitest-environment jsdom
// 真实 Crepe(jsdom):编辑模式里的结构性编辑保存后,读回的结构与编辑器里一致(第九十一轮审计 B 组)。见同目录 README.md。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { equivalentBlock } from '../../panels/Editor/milkdown-source-blocks';
import { closeAll, key, open, paste, posOf, setSel, typeText, type Opened } from './harness';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

afterEach(closeAll);

/** 保存结果读回与编辑器文档等价、没有报告写不出;返回保存结果与读回的文档。 */
function save(o: Opened): { out: string; back: PmNode } {
  const out = o.crepe.getMarkdown();
  const back = o.parse(out);
  expect(equivalentBlock(back, o.view.state.doc), `读回与编辑器不同:\n${out}`).toBe(true);
  expect(o.blocks.lossy(), out).toBe(false);
  return { out, back };
}

/** 节点里所有子孙节点的类型名(先序)。 */
function types(node: PmNode): string[] {
  const out: string[] = [];
  node.descendants((n) => {
    out.push(n.type.name);
  });
  return out;
}

function deleteWord(o: Opened, word: string): void {
  setSel(o.view, posOf(o.view, word), posOf(o.view, word, true));
  key(o.view, 'Backspace');
  key(o.view, 'Backspace');
}

describe('紧凑列表项里的空子项 / 多块(B 组 1 / 2):保存后父项不变标题、子列表不并进父段落', () => {
  it.each([
    ['无序', '# Notes\n\n- parent\n  - child\n- other\n'],
    ['有序', '1. parent\n   1. child\n   2. child2\n2. other\n'],
    ['任务', '- [ ] parent\n  - [ ] child\n'],
  ])('%s:首个子项开头回车(空的首个子项)', async (_label, doc) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'child'));
    key(o.view, 'Enter');
    const { out, back } = save(o);
    // 父项仍是「段落 + 子列表」,子列表首项为空;列表里没有标题、没有被并进父段落的硬换行
    const list = back.lastChild!;
    expect(list.firstChild!.child(1).type.name).toMatch(/_list$/);
    expect(types(list)).not.toContain('heading');
    expect(types(list)).not.toContain('hardbreak');
    expect(out).toMatch(/parent\n\n {2,3}(?:-|1\.)\n/);
  });

  it('列表项末尾回车再 Tab(新建空子项)', async () => {
    const o = await open('- parent\n- other\n');
    setSel(o.view, posOf(o.view, 'parent', true));
    key(o.view, 'Enter');
    key(o.view, 'Tab');
    const { back } = save(o);
    expect(types(back)).not.toContain('heading');
    expect(back.firstChild!.childCount).toBe(2);
  });

  it('删空嵌套有序列表唯一子项的文字:读回仍是子列表(不成父段落的续行)', async () => {
    const o = await open('- parent\n  1. x\n');
    setSel(o.view, posOf(o.view, 'x'), posOf(o.view, 'x', true));
    key(o.view, 'Backspace');
    const { back } = save(o);
    expect(types(back)).toContain('ordered_list');
  });

  it.each([
    ['段落 + 表格 + 段落', ' x\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nafter table', 'table'],
    ['段落 + 分隔线 + 段落', 'more\n\n---\n\nafter', 'hr'],
    ['段落 + 起始非 1 的有序列表', 'text\n\n3. three\n4. four', 'ordered_list'],
  ])('往紧凑列表项粘贴 %s', async (_label, text, kind) => {
    const o = await open('- item\n- two\n');
    setSel(o.view, posOf(o.view, 'item', true));
    paste(o.view, { text });
    expect(types(o.view.state.doc)).toContain(kind);
    const { back } = save(o);
    expect(types(back)).toContain(kind);
    expect(types(back)).not.toContain('heading');
    if (kind === 'table') {
      let rows = 0;
      back.descendants((n) => {
        if (n.type.name === 'table') rows = n.childCount;
      });
      expect(rows).toBe(2);
    }
    if (kind === 'ordered_list') {
      let order = 0;
      back.descendants((n) => {
        if (n.type.name === 'ordered_list') order = Number(n.attrs.order);
      });
      expect(order).toBe(3);
    }
  });

  it('能打断段落的子块照旧紧凑:子列表里改字不补空行', async () => {
    const o = await open('- parent\n  - child\n- other\n');
    setSel(o.view, posOf(o.view, 'child', true));
    typeText(o.view, 'x');
    expect(save(o).out).toBe('- parent\n  - childx\n- other\n');
  });
});

describe('自动链接里不加转义(B 组 3):含 `$` / 反引号的裸链接所在段落拆段后 href 不变', () => {
  it.each([
    ['https://exam$ple.com/p', ' and `$x` code'],
    ['https://example.com/a`b', ' cost $5 and $x$'],
    ['https://example.com/a$b', ' and `$x` code'],
  ])('%s', async (url, tail) => {
    const o = await open(`First part. Bare ${url} link${tail}\n`);
    setSel(o.view, posOf(o.view, 'First part.', true));
    key(o.view, 'Enter');
    const { out, back } = save(o);
    const hrefs: string[] = [];
    back.descendants((n) => {
      for (const m of n.marks) if (m.type.name === 'link') hrefs.push(String(m.attrs.href));
    });
    expect(hrefs).toEqual([url]);
    expect(out).not.toMatch(/<[^>]*\\[^>]*>/);
  });
});

describe('HTML 块所在行末打字(B 组 4)', () => {
  it('打的字与 HTML 块之间写空行,不并进原始 HTML', async () => {
    const o = await open('<div align="center">\n  <b>hi</b>\n</div>\n\npara\n');
    let pos = -1;
    o.view.state.doc.descendants((n, p) => {
      if (n.type.name === 'html' && pos < 0) pos = p + n.nodeSize;
    });
    setSel(o.view, pos);
    typeText(o.view, 'typed');
    const { out, back } = save(o);
    expect(out).toBe('<div align="center">\n  <b>hi</b>\n</div>\n\ntyped\n\npara\n');
    expect(back.firstChild!.firstChild!.attrs.value).toBe('<div align="center">\n  <b>hi</b>\n</div>');
  });

  it('行内 HTML(段中、类型 7)后打字照旧同段', async () => {
    const o = await open('Inline <kbd>K</kbd> html\n');
    setSel(o.view, posOf(o.view, 'html', true));
    typeText(o.view, 'x');
    expect(save(o).out).toBe('Inline <kbd>K</kbd> htmlx\n');
  });
});

describe('相邻规则只在确有必要时改写(B 组 5)', () => {
  it('列表与未编辑的 ~~~ 围栏代码块变成相邻(全文风格是 ``` 围栏):两块都逐字节不变', async () => {
    const o = await open('```js\nx\n```\n\n- a\n- b\n\nmid\n\n~~~\ntilde\n~~~\n');
    deleteWord(o, 'mid');
    expect(save(o).out).toBe('```js\nx\n```\n\n- a\n- b\n\n~~~\ntilde\n~~~\n');
  });

  it('符号不同的两个原样列表变成相邻:都原样', async () => {
    const o = await open('- a\n- b\n\nmid\n\n+ c\n+ d\n');
    deleteWord(o, 'mid');
    expect(save(o).out).toBe('- a\n- b\n\n+ c\n+ d\n');
  });

  it('新列表挨着原样的松散列表:原样列表不动(不补空行),新列表换用别的符号,读回仍是两个列表', async () => {
    const o = await open('intro\n\nmid\n\n- loose\n\n- list\n');
    const list = o.parse('- p1\n- p2\n').firstChild!;
    let from = -1;
    let to = -1;
    o.view.state.doc.forEach((n, p) => {
      if (n.textContent === 'mid') [from, to] = [p, p + n.nodeSize];
    });
    o.view.dispatch(o.view.state.tr.replaceWith(from, to, list));
    const { out, back } = save(o);
    expect(out).toBe('intro\n\n* p1\n* p2\n\n- loose\n\n- list\n');
    expect(back.childCount).toBe(3);
  });

  it('同符号的两个原样列表变成相邻:仍按 remark 换用符号(否则合并成一个列表)', async () => {
    const o = await open('- a\n\nmid\n\n- c\n');
    deleteWord(o, 'mid');
    expect(save(o).back.childCount).toBe(2);
  });
});

describe('安全网:没有等价写法就报告写不出,不静默采用', () => {
  it('equivalentBlock 递归比较结构与关键属性,只放过写不出的差别', async () => {
    const o = await open('x\n');
    const eq = (a: string, b: string): boolean => equivalentBlock(o.parse(a), o.parse(b));
    expect(eq('[a](https://x.y/1)\n', '[a](https://x.y/2)\n')).toBe(false); // 链接 href
    expect(eq('- a\n  - b\n', '- a\n- b\n')).toBe(false); // 子列表变成兄弟项
    expect(eq('- a\n  - b\n', '- a\n  b\n')).toBe(false); // 子列表并进父段落
    expect(eq('3. a\n', '1. a\n')).toBe(false); // 有序列表起始号
    expect(eq('| a |\n|---|\n| 1 |\n', '| a |\n|---|\n| 1 |\n| 2 |\n')).toBe(false); // 表格行数
    expect(eq('<div>\nx\n</div>\n', '<div>\ny\n</div>\n')).toBe(false); // HTML 块内容
    expect(eq('- a\n- b\n', '- a\n\n- b\n')).toBe(true); // 松紧写不出差别
  });

  it('被改动的块没有等价写法:写回该块原文并报告写不出,其余块照旧', async () => {
    const o = await open('a\n\nb\n');
    const schema = o.view.state.schema;
    let from = -1;
    let to = -1;
    o.view.state.doc.forEach((n, p) => {
      if (n.textContent === 'b') [from, to] = [p + 1, p + n.nodeSize - 1];
    });
    // 删除线末尾是加粗、紧接字母写不出(`~~d**e**~~f`:收尾的 `~~` 前是标点、后是字母,不能收尾)
    const strike = schema.marks.strike_through!.create();
    const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
    o.view.dispatch(o.view.state.tr.replaceWith(from, to, nodes));
    expect(o.crepe.getMarkdown()).toBe('a\n\nb\n');
    expect(o.blocks.lossy()).toBe(true);
    expect(o.blocks.lossyKind()).toBe('block');
  });
});

describe('标记首尾的空白(第九十二轮审计 A 组 1):移到标记外照常保存,不报告写不出', () => {
  it('加粗里删掉最后一个词:写成 `**foo**` 加两个空格(编辑器里就是两个空格),读回等价', async () => {
    const o = await open('Some **foo bar** text.\n\nOther para.\n');
    setSel(o.view, posOf(o.view, 'bar'), posOf(o.view, 'bar', true));
    key(o.view, 'Backspace');
    expect(save(o).out).toBe('Some **foo**  text.\n\nOther para.\n');
  });

  it.each([
    ['strong', '**hello** world\n'],
    ['emphasis', '*hello* world\n'],
    ['strike_through', '~~hello~~ world\n'],
    ['link', '[hello](https://a.b) world\n'],
  ])('选中「hello 」加 %s:空白写在标记外', async (mark, expected) => {
    const o = await open('hello world\n');
    const [a, b] = [posOf(o.view, 'hello '), posOf(o.view, 'hello ', true)];
    const type = o.view.state.schema.marks[mark]!;
    o.view.dispatch(o.view.state.tr.addMark(a, b, type.create(mark === 'link' ? { href: 'https://a.b' } : {})));
    expect(save(o).out).toBe(expected);
  });

  it.each([
    ['标题', '# hello world\n'],
    ['表格格', '| hello world | b |\n|---|---|\n| 1 | 2 |\n'],
    ['列表项', '- hello world\n- two\n'],
    ['嵌套在斜体里', '*hello world*\n'],
  ])('%s里给「hello 」加粗同样照常保存', async (_name, doc) => {
    const o = await open(doc);
    const strong = o.view.state.schema.marks.strong!.create();
    o.view.dispatch(o.view.state.tr.addMark(posOf(o.view, 'hello '), posOf(o.view, 'hello ', true), strong));
    expect(save(o).out).toContain('**hello**');
  });

  it('粗体末尾打空格、只给一个空格加删除线:照常保存,不写出字面 `~~~~`', async () => {
    const o = await open('**bold** x\n');
    setSel(o.view, posOf(o.view, 'bold', true));
    typeText(o.view, ' ');
    save(o);
    const p = await open('a b\n');
    const at = posOf(p.view, ' ');
    p.view.dispatch(p.view.state.tr.addMark(at, at + 1, p.view.state.schema.marks.strike_through!.create()));
    expect(save(p).out).toBe('a b\n');
  });

  // 第九十四轮修复时普通编辑模糊测试查出:链接移出的末尾空白与斜体自己的末尾空白是两个文字节点,斜体只移出了最后一个
  it('斜体里的链接与斜体末尾各删一个词(`*x [b c](url) d*`):两层末尾空白都移到斜体外,照常保存', async () => {
    const o = await open('p *x [b c](https://e.f) d* y\n');
    for (const w of ['c', 'd']) {
      const a = posOf(o.view, w);
      o.view.dispatch(o.view.state.tr.delete(a, a + 1));
    }
    expect(save(o).out).toBe('p *x [b](https://e.f)*   y\n');
  });

  it('软换行前打的空格(行尾空白写不出):照常保存;两个空格不写出(否则成了硬换行)', async () => {
    const o = await open('Soft\nwrapped line\n');
    setSel(o.view, posOf(o.view, 'Soft', true));
    typeText(o.view, ' ');
    save(o);
    typeText(o.view, ' ');
    expect(save(o).out).toBe('Soft\nwrapped line\n');
  });

  it('段首 / 列表项首只剩空白再接标记:行首空白写成 `&#x20;`,段落不并进上面的列表、子列表仍是子列表', async () => {
    const o = await open('- a\n- b\n\nSome **foo** text.\n');
    // 删掉「Some」后段首剩两个空格(一个原有、一个打的)
    setSel(o.view, posOf(o.view, 'Some'), posOf(o.view, 'Some', true));
    key(o.view, 'Backspace');
    setSel(o.view, posOf(o.view, ' '));
    typeText(o.view, ' ');
    const { out, back } = save(o);
    expect(out).toBe('- a\n- b\n\n&#x20; **foo** text.\n');
    expect(back.childCount).toBe(2);
    const p = await open('- parent\n  - child\n');
    p.view.dispatch(p.view.state.tr.insertText(' ', posOf(p.view, 'parent')));
    p.view.dispatch(p.view.state.tr.delete(posOf(p.view, 'parent'), posOf(p.view, 'parent', true)));
    expect(types(save(p).back)).toEqual(['bullet_list', 'list_item', 'paragraph', 'text', 'bullet_list', 'list_item', 'paragraph', 'text']);
  });

  it('equivalentBlock 仍比出标记里的文字、行内代码里的空白', async () => {
    const o = await open('x\n');
    const eq = (a: string, b: string): boolean => equivalentBlock(o.parse(a), o.parse(b));
    expect(eq('**ab**\n', '**a**b\n')).toBe(false);
    expect(eq('`a `b\n', '`a` b\n')).toBe(false);
    expect(eq('a **b** c\n', 'a b c\n')).toBe(false);
    expect(eq('**a b**\n', '**a** **b**\n')).toBe(true); // 空白上的加粗写不出差别
  });
});

// 第九十三轮审计 A 组 1 / 3:上游 moveSpaces 只移半角空格;CommonMark「Unicode 空白」(micromark 按 `\s`)紧挨着的 `**` 不能收尾 /
// 开头,写成 `**ab　**` 读回不是加粗 → 整段存不下来。只剩空白的链接写成看不见的 `[](url)`。
describe('标记首尾的全角空格 / 不换行空格 / 制表符:移到标记外照常保存', () => {
  const SPACES = [
    ['全角空格', '　'],
    ['不换行空格', ' '],
    ['制表符', '\t'],
  ] as const;

  it.each(SPACES)('`x **ab␣cd** y`(␣ 为%s)删掉 cd:写成 `**ab**` 后接该空白', async (_name, ws) => {
    const o = await open(`x **ab${ws}cd** y\n`);
    setSel(o.view, posOf(o.view, 'cd'), posOf(o.view, 'cd', true));
    key(o.view, 'Backspace');
    expect(save(o).out).toBe(`x **ab**${ws} y\n`);
  });

  const MARKS = [
    ['strong', '**'],
    ['emphasis', '*'],
    ['strike_through', '~~'],
  ] as const;
  it.each(SPACES.flatMap(([name, ws]) => MARKS.map(([mark, d]) => [name, mark, ws, d] as const)))(
    '%s:给「hello+空白」/「空白+world」加 %s,空白写在标记外',
    async (_name, mark, ws, d) => {
      const o = await open(`x hello${ws}world y\n`);
      const type = o.view.state.schema.marks[mark]!;
      const [a, b] = [posOf(o.view, 'hello'), posOf(o.view, `hello${ws}`, true)];
      o.view.dispatch(o.view.state.tr.addMark(a, b, type.create()));
      expect(save(o).out).toBe(`x ${d}hello${d}${ws}world y\n`);
      const p = await open(`x hello${ws}world y\n`);
      const [c, e] = [posOf(p.view, `${ws}world`), posOf(p.view, 'world', true)];
      p.view.dispatch(p.view.state.tr.addMark(c, e, p.view.state.schema.marks[mark]!.create()));
      expect(save(p).out).toBe(`x hello${ws}${d}world${d} y\n`);
    },
  );

  it.each(SPACES)('嵌套的斜体在加粗里、末尾是%s:两层都移出', async (_name, ws) => {
    const o = await open(`x hello${ws}world y\n`);
    const { schema } = o.view.state;
    const [a, b] = [posOf(o.view, 'hello'), posOf(o.view, `hello${ws}`, true)];
    o.view.dispatch(o.view.state.tr.addMark(a, b, schema.marks.strong!.create()).addMark(a + 2, b, schema.marks.emphasis!.create()));
    expect(save(o).out).toBe(`x **he*llo***${ws}world y\n`);
  });

  it.each([['半角空格', ' '] as const, ...SPACES])('只给%s加链接:去掉链接标记、空白保留,不留看不见的 `[](url)`', async (_name, ws) => {
    const o = await open(`a${ws}b\n`);
    const at = posOf(o.view, ws);
    o.view.dispatch(o.view.state.tr.addMark(at, at + 1, o.view.state.schema.marks.link!.create({ href: 'https://e.x' })));
    expect(save(o).out).toBe(`a${ws}b\n`);
  });
});
