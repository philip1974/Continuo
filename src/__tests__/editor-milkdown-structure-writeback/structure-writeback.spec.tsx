// @vitest-environment jsdom
// 真实 Crepe(jsdom):编辑模式里的结构性编辑保存后,读回的结构与编辑器里一致(第九十一轮审计 B 组)。见同目录 README.md。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { joinTextblockBackward } from '@milkdown/kit/prose/commands';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { equivalentBlock, matchLevel } from '../../panels/Editor/milkdown-source-blocks';
import { closeAll, cut, key, open, paste, posOf, setSel, typeText, type Opened } from './harness';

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

// 第 81 轮:回车两次退出列表(列表拆成两段、中间一个空段落)后退格反悔 —— 此前只删掉空段落,两段留成相邻的两个列表:
// 净改动为零,保存却把后半段标记改成 `4)` / `*`(相邻列表须换标记),再加项编号重复(3、4、4、5)。
describe('两个同种列表之间的空段落上退格:删掉空段落并把两个列表并回一个', () => {
  it.each([
    ['有序', '3. aa1\n4. bb2\n5. cc3\n'],
    ['无序', '- aa1\n- bb2\n- cc3\n'],
    ['任务', '- [ ] aa1\n- [x] bb2\n'],
  ])('%s:回车、回车、退格 → 保存结果同原文,光标回到原处', async (_label, doc) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'aa1', true));
    key(o.view, 'Enter');
    key(o.view, 'Enter');
    key(o.view, 'Backspace');
    expect(save(o).out).toBe(doc);
    typeText(o.view, 'Z');
    expect(save(o).out).toBe(doc.replace('aa1', 'aa1Z'));
  });

  it('并回后再加项:编号接着排', async () => {
    const o = await open('3. aa1\n4. bb2\n5. cc3\n');
    setSel(o.view, posOf(o.view, 'aa1', true));
    key(o.view, 'Enter');
    key(o.view, 'Enter');
    key(o.view, 'Backspace');
    key(o.view, 'Enter');
    typeText(o.view, 'N');
    expect(save(o).out).toBe('3. aa1\n4. N\n5. bb2\n6. cc3\n');
  });

  it('删空两个有序列表之间的段落再退格:并成一个列表', async () => {
    const o = await open('1. aa1\n\npp9\n\n2. bb2\n3. cc3\n');
    setSel(o.view, posOf(o.view, 'pp9'), posOf(o.view, 'pp9', true));
    key(o.view, 'Backspace');
    key(o.view, 'Backspace');
    const { out, back } = save(o);
    expect(back.childCount).toBe(1);
    expect(out).not.toContain(')');
  });

  it('符号不同的两个无序列表(编辑器里是同一种列表)同样并成一个,按前一个的符号', async () => {
    const o = await open('- a\n- b\n\nmid\n\n+ c\n+ d\n');
    deleteWord(o, 'mid');
    expect(save(o).out).toBe('- a\n- b\n- c\n- d\n');
  });

  it('不同种的列表之间、有字的段落、列表与段落之间:照旧', async () => {
    const o = await open('- aa1\n\npp9\n\n1. bb2\n');
    setSel(o.view, posOf(o.view, 'pp9'), posOf(o.view, 'pp9', true));
    key(o.view, 'Backspace');
    key(o.view, 'Backspace');
    const { back } = save(o);
    expect(back.lastChild!.type.name).toBe('ordered_list');
    expect(back.firstChild!.type.name).toBe('bullet_list');
  });
});

/** 直接删掉文字为 text 的顶层块(不经按键:两个列表之间的空段落上退格会把列表并成一个)。 */
function removeBlock(o: Opened, text: string): void {
  let from = -1;
  let to = -1;
  o.view.state.doc.forEach((n, p) => {
    if (n.textContent === text) [from, to] = [p, p + n.nodeSize];
  });
  o.view.dispatch(o.view.state.tr.delete(from, to));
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
    removeBlock(o, 'mid');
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
    removeBlock(o, 'mid');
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

  // 第九十六轮审计:写回的「原文」此前是挂载时的内容 —— 先写出(保存)的改动 A 在之后出现写不出的改动 B 时被退回
  describe('先写出的改动不被之后写不出的改动退回', () => {
    /** 把段落 `text` 换成写不出的 `~~d**e**~~f`(见上)。 */
    const unwritable = (o: Opened, text: string): void => {
      const schema = o.view.state.schema;
      let from = -1;
      let to = -1;
      o.view.state.doc.forEach((n, p) => {
        if (n.textContent === text) [from, to] = [p + 1, p + n.nodeSize - 1];
      });
      const strike = schema.marks.strike_through!.create();
      const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
      o.view.dispatch(o.view.state.tr.replaceWith(from, to, nodes));
    };

    it('A 在别的块:写不出的块写回原文,A 仍在(回归守护)', async () => {
      const o = await open('a\n\nb\n');
      setSel(o.view, posOf(o.view, 'a', true));
      typeText(o.view, 'A');
      expect(save(o).out).toBe('aA\n\nb\n');
      unwritable(o, 'b');
      expect(o.crepe.getMarkdown()).toBe('aA\n\nb\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('A 在同一块:写不出时写回该块含 A 的内容', async () => {
      const o = await open('a\n\nb\n');
      setSel(o.view, posOf(o.view, 'b', true));
      typeText(o.view, 'A');
      expect(save(o).out).toBe('a\n\nbA\n');
      unwritable(o, 'bA');
      expect(o.crepe.getMarkdown()).toBe('a\n\nbA\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('整篇写回原文时同样含 A(段落移过没闭合的注释块)', async () => {
      const o = await open('first\n\npara\n\n<!--\nopen\n');
      setSel(o.view, posOf(o.view, 'first', true));
      typeText(o.view, 'A');
      expect(save(o).out).toBe('firstA\n\npara\n\n<!--\nopen\n');
      setSel(o.view, posOf(o.view, 'para'));
      key(o.view, 'ArrowDown', { alt: true });
      expect(o.crepe.getMarkdown()).toBe('firstA\n\npara\n\n<!--\nopen\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    // 第九十七轮审计 A 组:先写出的内容与当时的视图文档块数对不上(写出时被允许的结构差异)→ 此前重建失败、退回挂载时的原文
    it('编辑器里有只含硬换行的段落(写出时不写):同块写不出时仍写回含 A 的内容', async () => {
      const o = await open('a\n\nb\n');
      setSel(o.view, posOf(o.view, 'a', true));
      key(o.view, 'Enter');
      key(o.view, 'Enter', { shift: true });
      setSel(o.view, posOf(o.view, 'b', true));
      typeText(o.view, 'A');
      expect(o.crepe.getMarkdown()).toBe('a\n\nbA\n');
      expect(o.blocks.lossy()).toBe(false);
      unwritable(o, 'bA');
      expect(o.crepe.getMarkdown()).toBe('a\n\nbA\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('HTML 块并进段落(写出时拆成块):同块写不出时仍写回含 A 的内容', async () => {
      const o = await open('para\n\n<div>hi</div>\n\nmore\n\nb\n');
      setSel(o.view, posOf(o.view, 'para', true));
      key(o.view, 'Delete');
      setSel(o.view, posOf(o.view, 'b', true));
      typeText(o.view, 'A');
      expect(o.crepe.getMarkdown()).toBe('para\n\n<div>hi</div>\n\nmore\n\nbA\n');
      expect(o.blocks.lossy()).toBe(false);
      unwritable(o, 'bA');
      expect(o.crepe.getMarkdown()).toBe('para\n\n<div>hi</div>\n\nmore\n\nbA\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('HTML 块并进段落后整篇写回:仍含 A', async () => {
      const doc = 'first\n\npara\n\n<div>hi</div>\n\nmore\n\npara2\n\n<!--\nopen\n';
      const o = await open(doc);
      setSel(o.view, posOf(o.view, 'first', true));
      typeText(o.view, 'A');
      setSel(o.view, posOf(o.view, 'para', true));
      key(o.view, 'Delete');
      const saved = o.crepe.getMarkdown();
      expect(saved).toBe(`firstA${doc.slice('first'.length)}`);
      expect(o.blocks.lossy()).toBe(false);
      setSel(o.view, posOf(o.view, 'para2'));
      key(o.view, 'ArrowDown', { alt: true });
      expect(o.crepe.getMarkdown()).toBe(saved);
      expect(o.blocks.lossy()).toBe(true);
    });

    it('写不出之后再写不出:仍写回最近一次写出的内容(不因上次写不出而丢掉)', async () => {
      const o = await open('a\n\nb\n\nc\n');
      setSel(o.view, posOf(o.view, 'a', true));
      key(o.view, 'Enter');
      key(o.view, 'Enter', { shift: true });
      setSel(o.view, posOf(o.view, 'b', true));
      typeText(o.view, 'A');
      expect(o.crepe.getMarkdown()).toBe('a\n\nbA\n\nc\n');
      unwritable(o, 'bA');
      expect(o.crepe.getMarkdown()).toBe('a\n\nbA\n\nc\n');
      unwritable(o, 'c');
      expect(o.crepe.getMarkdown()).toBe('a\n\nbA\n\nc\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('外部同步后以同步内容为原文:写不出时写回同步内容,不写回同步前写出的', async () => {
      const o = await open('a\n\nb\n');
      setSel(o.view, posOf(o.view, 'b', true));
      typeText(o.view, 'A');
      expect(o.crepe.getMarkdown()).toBe('a\n\nbA\n');
      const synced = 'x\n\nbS\n';
      const next = o.blocks.parse(synced) as PmNode;
      o.view.dispatch(o.view.state.tr.replaceWith(0, o.view.state.doc.content.size, next.content));
      o.blocks.resync(synced);
      unwritable(o, 'bS');
      expect(o.crepe.getMarkdown()).toBe(synced);
      expect(o.blocks.lossy()).toBe(true);
    });

    it('CRLF 文件同样(写回的内容仍是 CRLF)', async () => {
      const o = await open('a\r\n\r\nb\r\n');
      setSel(o.view, posOf(o.view, 'b', true));
      typeText(o.view, 'A');
      expect(o.crepe.getMarkdown()).toBe('a\r\n\r\nbA\r\n');
      unwritable(o, 'bA');
      expect(o.crepe.getMarkdown()).toBe('a\r\n\r\nbA\r\n');
      expect(o.blocks.lossy()).toBe(true);
    });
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

/** 顶层块的类型(去掉空段落)。 */
function topTypes(doc: PmNode): string[] {
  const out: string[] = [];
  doc.forEach((n) => {
    if (!(n.type.name === 'paragraph' && n.childCount === 0)) out.push(n.type.name);
  });
  return out;
}

// 第九十五轮审计 B 组 1 / 2:两块变相邻时原样拼接被 CommonMark 合并(缩进代码块并进前面的列表 / 脚注定义 / 缩进代码块),
// 或 remark 写出 `<!---->` 隔开(读回多一个 HTML 块)
describe('缩进代码块变成紧跟列表 / 脚注定义 / 缩进代码块:写成围栏,读回仍是两块', () => {
  it.each([
    ['缩进代码块', '    a\n\npara\n\n    b\n', '    a\n\n```\nb\n```\n'],
    ['列表', '- a\n\npara\n\n    b\n', '- a\n\n```\nb\n```\n'],
    ['有序列表', '1. a\n\npara\n\n    b\n', '1. a\n\n```\nb\n```\n'],
    ['脚注定义', 'x[^1]\n\n[^1]: foot\n\npara\n\n    b\n', 'x[^1]\n\n[^1]: foot\n\n```\nb\n```\n'],
  ])('%s + 段落 + 缩进代码块,删掉段落:前一块原样、代码块写成围栏', async (_label, doc, expected) => {
    const o = await open(doc);
    deleteWord(o, 'para');
    const { out, back } = save(o);
    expect(out).toBe(expected);
    expect(topTypes(back)).toEqual(topTypes(o.view.state.doc));
  });

  it('列表也被改动(整段走 remark):代码块写成围栏,不写 `<!---->`', async () => {
    const o = await open('- a\n\npara\n\n    b\n');
    setSel(o.view, posOf(o.view, 'a'), posOf(o.view, 'a', true));
    typeText(o.view, 'z');
    deleteWord(o, 'para');
    const { out } = save(o);
    expect(out).toBe('- z\n\n```\nb\n```\n');
  });

  it('代码里有 ``` :围栏比它长(不与代码内容冲突)', async () => {
    const o = await open('- a\n\npara\n\n    b ``` c\n');
    deleteWord(o, 'para');
    expect(save(o).out).toBe('- a\n\n````\nb ``` c\n````\n');
  });
});

// 第九十五轮审计 B 组 2 / 5:整段走 remark 的块怎么写都不等价时,此前照写(磁盘上留下 `<!---->`、并进 HTML 的段落)
describe('整段走 remark 的块写不出:写回原文并报告写不出,不污染磁盘', () => {
  it('没闭合的 HTML 注释块后面移来一段:不并进注释,写回原文、报告写不出', async () => {
    const doc = 'para\n\n<!--\nopen\n';
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'para'));
    key(o.view, 'ArrowDown', { alt: true });
    expect(topTypes(o.view.state.doc)).toEqual(['paragraph', 'paragraph']);
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossy()).toBe(true);
  });

  // 第九十六轮审计 A 组 F1:只写回原文第 a、b 块之间那一段时,移进这一段的块两头都没写
  it('段落移过没闭合的 HTML 注释块(⌥↓ 两次):整篇写回原文,Intro 不丢', async () => {
    const doc = 'Intro paragraph\n\nNotes below\n\n<!-- TODO: finish\nthe draft\n';
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'Intro'));
    key(o.view, 'ArrowDown', { alt: true });
    key(o.view, 'ArrowDown', { alt: true });
    expect(o.view.state.doc.lastChild!.textContent).toBe('Intro paragraph');
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossyKind()).toBe('block');
  });

  it('别处另有写得出的改动:同样整篇写回原文(不半写),报告写不出', async () => {
    const doc = 'Head para\n\nIntro paragraph\n\nNotes below\n\n<!--\nopen\n';
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'Head', true));
    typeText(o.view, 'X');
    setSel(o.view, posOf(o.view, 'Intro'));
    key(o.view, 'ArrowDown', { alt: true });
    key(o.view, 'ArrowDown', { alt: true });
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossy()).toBe(true);
  });

  // 原位置的块按位置对上被移走的原文块:写不出时写回它的原文,它在新位置又原样写一份(磁盘上重复)
  it('段落移走(⌥↓)后在它原来的位置插入写不出的段落:整篇写回原文,移走的段落不写成两份', async () => {
    const doc = 'a\n\nb\n\nc\n';
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'b'));
    key(o.view, 'ArrowDown', { alt: true });
    expect(o.view.state.doc.lastChild!.textContent).toBe('b');
    const schema = o.view.state.schema;
    const strike = schema.marks.strike_through!.create();
    const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
    o.view.dispatch(o.view.state.tr.insert(o.view.state.doc.firstChild!.nodeSize, schema.nodes.paragraph!.create(null, nodes)));
    expect(o.view.state.doc.child(1).textContent).toBe('def');
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossy()).toBe(true);
  });

  // 第九十八轮审计 A 组 1:移走的块又改了内容(与原文不再逐字相同)→ 认不出它在别处,原位置写不出的块按位置写回它的原文,
  // 磁盘上旧版、新版各一份
  it('段落 ⌥↓ 移走后又改了内容、原位置前插入写不出的段落:整篇写回原文,不写成旧版 + 新版两份', async () => {
    const doc = 'Alpha\n\nBravo\n\nCharlie\n';
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'Bravo'));
    key(o.view, 'ArrowDown', { alt: true });
    expect(o.view.state.doc.lastChild!.textContent).toBe('Bravo');
    // Charlie 前回车、输入 `end.`、选中 `.` 斜体(`end*.*`:标点紧挨字母,写不出)
    setSel(o.view, posOf(o.view, 'Charlie'));
    key(o.view, 'Enter');
    setSel(o.view, posOf(o.view, 'Charlie'));
    typeText(o.view, 'end.');
    setSel(o.view, posOf(o.view, '.'), posOf(o.view, '.', true));
    key(o.view, 'i', { mod: true });
    setSel(o.view, posOf(o.view, 'Bravo', true));
    typeText(o.view, 'Z');
    expect(o.view.state.doc.lastChild!.textContent).toBe('BravoZ');
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossy()).toBe(true);
  });

  it('两段对调后都改了内容、移到前面的那段写不出:整篇写回原文(位置一一对应也不按位置写回)', async () => {
    const doc = 'Alpha\n\nBravo\n\nCharlie\n';
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'Bravo'));
    key(o.view, 'ArrowDown', { alt: true });
    setSel(o.view, posOf(o.view, 'Bravo', true));
    typeText(o.view, 'Z');
    const schema = o.view.state.schema;
    const strike = schema.marks.strike_through!.create();
    const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
    o.view.dispatch(o.view.state.tr.replaceWith(posOf(o.view, 'Charlie'), posOf(o.view, 'Charlie', true), nodes));
    expect(o.view.state.doc.child(1).textContent).toBe('def');
    expect(o.view.state.doc.child(2).textContent).toBe('BravoZ');
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossy()).toBe(true);
  });

  it('列表项移到另一个列表后原列表写不出:整篇写回原文,移走的项不写成两份', async () => {
    const doc = '- x\n- y\n\np\n\n- q\n';
    const o = await open(doc);
    const top = o.view.state.doc;
    const list1 = top.child(0);
    const item = list1.child(1);
    const list2At = list1.nodeSize + top.child(1).nodeSize;
    const tr = o.view.state.tr
      .insert(list2At + top.child(2).nodeSize - 1, item)
      .delete(1 + list1.child(0).nodeSize, 1 + list1.child(0).nodeSize + item.nodeSize);
    const schema = o.view.state.schema;
    const strike = schema.marks.strike_through!.create();
    tr.replaceWith(3, 4, [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')]);
    o.view.dispatch(tr);
    expect(o.view.state.doc.child(0).textContent).toBe('def');
    expect(o.view.state.doc.child(2).textContent).toBe('qy');
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossy()).toBe(true);
  });

  // 第九十九轮审计 A 组:原地改(段首回车上方空一行、标题 id 同步 / 改级别换掉块的外壳)此前被当成移走 → 整篇写回最近写出的内容,
  // 写不出期间已存盘的别段改动被退回、之后的改动不落盘
  describe('原地改仍按块写回:写不出的块之外的改动照常写出', () => {
    /** 在 `word` 末尾输入 `.` 并单独加斜体(`word*.*`:标点紧挨字母,写不出)。 */
    const unwritableDot = (o: Opened, word: string): void => {
      setSel(o.view, posOf(o.view, word, true));
      typeText(o.view, '.');
      setSel(o.view, posOf(o.view, `${word}.`, true) - 1, posOf(o.view, `${word}.`, true));
      key(o.view, 'i', { mod: true });
    };
    const append = (o: Opened, word: string, text: string): void => {
      setSel(o.view, posOf(o.view, word, true));
      typeText(o.view, text);
    };
    const headingAt = (o: Opened): number => {
      let at = -1;
      o.view.state.doc.forEach((n, p) => {
        if (at < 0 && n.type.name === 'heading') at = p;
      });
      return at;
    };

    it('写不出的段落段首回车(上方空一行):先前写出的别段改动不退回', async () => {
      const o = await open('Alpha\n\nBravo\n\nCharlie\n');
      unwritableDot(o, 'Alpha');
      append(o, 'Charlie', 'X');
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravo\n\nCharlieX\n');
      expect(o.blocks.lossy()).toBe(true);
      setSel(o.view, posOf(o.view, 'Alpha'));
      key(o.view, 'Enter');
      expect(o.view.state.doc.child(0).childCount).toBe(0);
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravo\n\nCharlieX\n');
      append(o, 'Bravo', 'Z');
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravoZ\n\nCharlieX\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('写不出的标题继续输入后标题 id 同步(换掉标题节点的属性):先前写出的别段改动不退回、之后的改动照常写出', async () => {
      const o = await open('# Title\n\nBody\n\nEnd\n');
      unwritableDot(o, 'Title');
      append(o, 'End', 'Y');
      expect(o.crepe.getMarkdown()).toBe('# Title\n\nBody\n\nEndY\n');
      append(o, '.', ' more');
      expect(o.view.state.doc.child(0).textContent).toBe('Title. more');
      // 同 markdown-heading-id 的 syncHeadingIds:setNodeMarkup 换 id,不进撤销历史
      const at = headingAt(o);
      const node = o.view.state.doc.nodeAt(at)!;
      o.view.dispatch(o.view.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, id: 'title-more' }).setMeta('addToHistory', false));
      append(o, 'Body', 'Z');
      expect(o.crepe.getMarkdown()).toBe('# Title\n\nBodyZ\n\nEndY\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('写不出的标题改级别(setBlockType):先前写出的别段改动不退回、之后的改动照常写出', async () => {
      const o = await open('# Title\n\nBody\n\nEnd\n');
      unwritableDot(o, 'Title');
      append(o, 'End', 'Y');
      expect(o.crepe.getMarkdown()).toBe('# Title\n\nBody\n\nEndY\n');
      const at = headingAt(o);
      o.view.dispatch(o.view.state.tr.setBlockType(at + 1, at + 1, o.view.state.schema.nodes.heading!, { level: 2 }));
      expect(o.view.state.doc.child(0).attrs.level).toBe(2);
      append(o, 'Body', 'Z');
      expect(o.crepe.getMarkdown()).toBe('# Title\n\nBodyZ\n\nEndY\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('段首退格把段落并进上一段、上方再插入一段,并成的段落写不出:不按位置当成被并进去的那段写回(整篇写回,不丢上一段)', async () => {
      const doc = 'Alpha\n\nBravo\n';
      const o = await open(doc);
      setSel(o.view, posOf(o.view, 'Bravo'));
      key(o.view, 'Backspace');
      expect(o.view.state.doc.child(0).textContent).toBe('AlphaBravo');
      unwritableDot(o, 'AlphaBravo');
      setSel(o.view, posOf(o.view, 'AlphaBravo'));
      key(o.view, 'Enter');
      setSel(o.view, 1);
      typeText(o.view, 'New');
      expect(o.view.state.doc.child(0).textContent).toBe('New');
      expect(o.crepe.getMarkdown()).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });

    // 第一百轮审计 A 组 1:段首打字后,块内选区跨过那个插入点替换 / 删除,此前被当成移走 → 整篇写回,已写出的别段改动被退回
    it('写不出的段落段首打字后双击选中整词重打:先前写出的别段改动不退回、之后的改动照常写出', async () => {
      const o = await open('Alpha\n\nBravo\n\nCharlie\n');
      unwritableDot(o, 'Alpha');
      append(o, 'Charlie', 'X');
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravo\n\nCharlieX\n');
      setSel(o.view, posOf(o.view, 'Alpha'));
      typeText(o.view, 'Big');
      setSel(o.view, posOf(o.view, 'BigAlpha'), posOf(o.view, 'BigAlpha', true));
      typeText(o.view, 'Gamma');
      append(o, 'Bravo', 'Z');
      expect(o.view.state.doc.child(0).textContent).toBe('Gamma.');
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravoZ\n\nCharlieX\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('写不出的段落段首打字后选中跨过插入点的一段退格:先前写出的别段改动不退回、之后的改动照常写出', async () => {
      const o = await open('Alpha\n\nBravo\n\nCharlie\n');
      unwritableDot(o, 'Alpha');
      append(o, 'Charlie', 'X');
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravo\n\nCharlieX\n');
      setSel(o.view, posOf(o.view, 'Alpha'));
      typeText(o.view, 'Big ');
      setSel(o.view, posOf(o.view, 'Big Alpha'), posOf(o.view, 'Big Al', true));
      key(o.view, 'Backspace');
      append(o, 'Bravo', 'Z');
      expect(o.view.state.doc.child(0).textContent).toBe('pha.');
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravoZ\n\nCharlieX\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    it('写不出的标题段首打字后选区跨过插入点替换:先前写出的别段改动不退回、之后的改动照常写出', async () => {
      const o = await open('# Title\n\nBody\n\nEnd\n');
      unwritableDot(o, 'Title');
      append(o, 'End', 'Y');
      expect(o.crepe.getMarkdown()).toBe('# Title\n\nBody\n\nEndY\n');
      setSel(o.view, posOf(o.view, 'Title'));
      typeText(o.view, 'My');
      setSel(o.view, posOf(o.view, 'MyTitle'), posOf(o.view, 'MyTi', true));
      typeText(o.view, 'Su');
      append(o, 'Body', 'Z');
      expect(o.view.state.doc.child(0).textContent).toBe('Sutle.');
      expect(o.crepe.getMarkdown()).toBe('# Title\n\nBodyZ\n\nEndY\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    // 第一百轮审计 A 组 2:写不出期间按块写出(别段的改动已上抛 / 存盘)后,再出现只能整篇写回的编辑,此前整篇写回的是更早那次
    // 写得出的内容,别段改动被退回
    it('写不出期间写出了别段改动,之后移块只能整篇写回:写回的是最近一次写出的内容,别段改动不退回', async () => {
      const o = await open('Alpha\n\nBravo\n\nCharlie\n\nDelta\n');
      unwritableDot(o, 'Alpha');
      append(o, 'Charlie', 'X');
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravo\n\nCharlieX\n\nDelta\n');
      expect(o.blocks.lossy()).toBe(true);
      setSel(o.view, posOf(o.view, 'Bravo', true));
      key(o.view, 'ArrowUp', { alt: true });
      expect(o.view.state.doc.child(0).textContent).toBe('Bravo');
      expect(o.crepe.getMarkdown()).toBe('Alpha\n\nBravo\n\nCharlieX\n\nDelta\n');
      expect(o.blocks.lossy()).toBe(true);
    });
  });

  // 第一百零一轮审计 A 组 1:写不出的块段首退格并进下一块里**嵌套**的段落(引用 / 列表项里的首段),顶层块数不变、两端都没被越过,
  // 此前仍判原地 → 按块写回它的原文,并进来的那段两边都不在,从磁盘上消失
  describe('写不出的块并进下一块里嵌套的段落:整篇写回,那段不丢', () => {
    const unwritableAtStart = (o: Opened, word: string): void => {
      const schema = o.view.state.schema;
      const strike = schema.marks.strike_through!.create();
      const at = posOf(o.view, word);
      const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
      o.view.dispatch(o.view.state.tr.insert(at, nodes));
    };
    // 引用首段段首退格自第 214 轮起提升出引用(milkdown-writing-keys);并进上一块这一结构改动仍可由其它途径产生(粘贴 / 插件命令等),
    // 这里直接执行 Milkdown core 原 Backspace 用的 joinTextblockBackward,继续守护写回
    const joinBack = (o: Opened, inQuote: boolean): void => {
      if (!inQuote) return void key(o.view, 'Backspace');
      expect(joinTextblockBackward(o.view.state, o.view.dispatch)).toBe(true);
    };

    it.each([
      ['引用里的首段', 'Intro para\n\n> quote one\n>\n> quote two\n\nTail para\n', 'Intro', 'quote one', 'quote two'],
      ['带子列表的列表项', 'Intro para\n\n- item one\n  - child two\n\nTail para\n', 'Intro', 'item one', 'child two'],
      ['写不出的标题 + 引用', '## Intro head\n\n> quote one\n>\n> quote two\n\nTail para\n', 'Intro', 'quote one', 'quote two'],
    ])('%s:段首退格并进写不出的上一块后保存,磁盘上仍有并进来的那段', async (name, doc, first, joined, rest) => {
      const o = await open(doc);
      unwritableAtStart(o, first);
      expect(o.crepe.getMarkdown()).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
      setSel(o.view, posOf(o.view, joined));
      joinBack(o, name.includes('引用'));
      expect(o.view.state.doc.child(0).textContent).toContain(joined);
      expect(o.view.state.doc.child(1).textContent).toBe(rest);
      const out = o.crepe.getMarkdown();
      expect(out).toContain(joined);
      expect(out).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });

    // 第 215 轮 A1-4:上面改用 joinTextblockBackward 后真实按键路径(writing-keys 把引用首段提升出引用)缺了写回覆盖
    it.each([
      ['上一块写不出', 'Intro para\n\n> quote one\n>\n> quote two\n\nTail para\n', 'Intro'],
      ['引用里的下一段写不出', 'Intro para\n\n> quote one\n>\n> quote two\n\nTail para\n', 'quote two'],
    ])('真实退格:引用首段提升出引用(%s)→ 整篇写回原文,报告写不出,那段不丢也不写成两份', async (_name, doc, unwritable) => {
      const o = await open(doc);
      unwritableAtStart(o, unwritable);
      expect(o.crepe.getMarkdown()).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
      setSel(o.view, posOf(o.view, 'quote one'));
      key(o.view, 'Backspace');
      expect(o.view.state.doc.child(1).type.name).toBe('paragraph');
      expect(o.view.state.doc.child(1).textContent).toBe('quote one');
      expect(o.view.state.doc.child(2).type.name).toBe('blockquote');
      const out = o.crepe.getMarkdown();
      expect(out.split('quote one')).toHaveLength(2);
      expect(out).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });

    it('段首退格把段落挪进上面写不出的引用、别处又拆出一段(块数不变):整篇写回,挪进去的段落不丢', async () => {
      const doc = '> quote one\n\nTail para\n\nEnd line\n';
      const o = await open(doc);
      unwritableAtStart(o, 'quote one');
      setSel(o.view, posOf(o.view, 'Tail para'));
      key(o.view, 'Backspace');
      expect(o.view.state.doc.child(0).type.name).toBe('blockquote');
      expect(o.view.state.doc.child(0).textContent).toContain('Tail para');
      setSel(o.view, posOf(o.view, 'End', true));
      key(o.view, 'Enter');
      expect(o.view.state.doc.childCount).toBe(3);
      const out = o.crepe.getMarkdown();
      expect(out).toContain('Tail para');
      expect(out).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });

    it('反过来:引用写不出、它的首段并进上一段 → 整篇写回,那段不写成两份', async () => {
      const doc = 'Intro para\n\n> quote one\n>\n> quote two\n';
      const o = await open(doc);
      unwritableAtStart(o, 'quote two');
      setSel(o.view, posOf(o.view, 'quote one'));
      joinBack(o, true);
      expect(o.view.state.doc.child(0).textContent).toBe('Intro paraquote one');
      const out = o.crepe.getMarkdown();
      expect(out.split('quote one')).toHaveLength(2);
      expect(out).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });
  });

  // 第一百零二轮 A 组:容器(引用 / 列表 / 任务列表 / 嵌套引用 / 带子列表的列表项)里有写不出的块时在容器内 ⌥↑ / ⌥↓(整段替换
  // 兄弟节点),容器里全部文字块的端点都被越过,此前判成移走 → 整篇写回,之后别处的改动都不落盘
  describe('容器内 ⌥↑↓ 仍是原地改:别处的改动照常写出', () => {
    it.each([
      ['两段引用', 'p0 text\n\n> q0 one\n>\n> q1 two\n\npz tail\n', 'q1', 'q1 two', 'q1', 'ArrowUp'],
      ['列表', 'p0 text\n\n- l0 a\n- l1 b\n\npz tail\n', 'l1', 'l1 b', 'l1', 'ArrowUp'],
      ['任务列表', 'p0 text\n\n- [ ] l0 todo\n- [x] l1 done\n\npz tail\n', 'l1', 'l1 done', 'l0', 'ArrowDown'],
      ['有序列表', 'p0 text\n\n1. l0 a\n2. l1 b\n\npz tail\n', 'l0', 'l0 a', 'l1', 'ArrowUp'],
      ['嵌套引用', 'p0 text\n\n> q0 outer\n>\n> > q1 inner\n\npz tail\n', 'q1', 'q1 inner', 'q0', 'ArrowDown'],
      ['带子列表的列表项', 'p0 text\n\n- l0 parent\n  - l1 child\n- l2 after\n\npz tail\n', 'l1', 'l1 child', 'l2', 'ArrowUp'],
    ])('%s:写不出的块所在容器里 ⌥↑ / ⌥↓ 后,别处打的字照常写出', async (_name, doc, word, text, mover, dir) => {
      const expected = doc.replace('p0 text', 'p0 textQ').replace('pz tail', 'pz tailRT');
      const o = await open(doc);
      const schema = o.view.state.schema;
      const strike = schema.marks.strike_through!.create();
      const at = posOf(o.view, word, true);
      const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
      o.view.dispatch(o.view.state.tr.replaceWith(at, posOf(o.view, text, true), nodes));
      setSel(o.view, posOf(o.view, 'p0 text', true));
      typeText(o.view, 'Q');
      expect(o.crepe.getMarkdown()).toBe(doc.replace('p0 text', 'p0 textQ'));
      const before = o.view.state.doc;
      setSel(o.view, posOf(o.view, mover, true));
      key(o.view, dir, { alt: true });
      expect(o.view.state.doc.eq(before)).toBe(false);
      setSel(o.view, posOf(o.view, 'pz tail', true));
      typeText(o.view, 'R');
      o.crepe.getMarkdown();
      setSel(o.view, posOf(o.view, 'pz tailR', true));
      typeText(o.view, 'T');
      expect(o.crepe.getMarkdown()).toBe(expected);
      expect(o.blocks.lossy()).toBe(true);
    });
  });

  // 第一百零二轮:行内文字(不是整块)剪切 / 拖进写不出的块。源块按编辑器写出(文字已不在)、目标块写不出按原文写回(文字也不在)
  // → 那段文字从磁盘上消失
  describe('行内文字挪进写不出的块:整篇写回,那段文字不丢', () => {
    const doc = 'Alpha para\n\nBravo moved words tail\n\nCharlie end\n';
    const unwritableAlpha = (o: Opened): void => {
      const schema = o.view.state.schema;
      const strike = schema.marks.strike_through!.create();
      const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
      o.view.dispatch(o.view.state.tr.insert(posOf(o.view, 'Alpha'), nodes));
      expect(o.crepe.getMarkdown()).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    };

    it('剪切一段文字粘进写不出的段落后保存:磁盘上仍有这段文字', async () => {
      const o = await open(doc);
      unwritableAlpha(o);
      setSel(o.view, posOf(o.view, 'moved'), posOf(o.view, 'words ', true));
      const clip = cut(o.view);
      setSel(o.view, posOf(o.view, 'para', true));
      paste(o.view, clip);
      expect(o.view.state.doc.child(0).textContent).toContain('moved words');
      expect(o.view.state.doc.child(1).textContent).toBe('Bravo tail');
      const out = o.crepe.getMarkdown();
      expect(out).toContain('moved words');
      expect(out).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });

    it('拖动一段文字进写不出的段落(一个事务):整篇写回,磁盘上仍有这段文字', async () => {
      const o = await open(doc);
      unwritableAlpha(o);
      const [a, b] = [posOf(o.view, 'moved'), posOf(o.view, 'words', true)];
      const slice = o.view.state.doc.slice(a, b);
      const tr = o.view.state.tr.delete(a, b);
      const at = tr.mapping.map(posOf(o.view, 'para', true));
      o.view.dispatch(tr.replaceRange(at, at, slice).setMeta('uiEvent', 'drop'));
      expect(o.view.state.doc.child(0).textContent).toContain('moved words');
      expect(o.crepe.getMarkdown()).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
      // 挪进来的文字仍在写不出的段落里:之后别处再改、再写出,仍整篇写回
      setSel(o.view, posOf(o.view, 'end', true));
      typeText(o.view, 'X');
      expect(o.crepe.getMarkdown()).toBe(doc);
    });

    it('连同写不出的内容一起拖出写不出的段落、放进别的段落(它因此写不出):整篇写回,挪走的原文不丢', async () => {
      const o = await open(doc);
      unwritableAlpha(o);
      const [a, b] = [posOf(o.view, 'Alpha') - 3, posOf(o.view, 'Alpha', true)];
      const slice = o.view.state.doc.slice(a, b);
      const tr = o.view.state.tr.delete(a, b);
      const at = tr.mapping.map(posOf(o.view, 'end', true));
      o.view.dispatch(tr.replaceRange(at, at, slice).setMeta('uiEvent', 'drop'));
      expect(o.view.state.doc.child(0).textContent).toBe(' para');
      expect(o.view.state.doc.child(2).textContent).toBe('Charlie enddefAlpha');
      expect(o.crepe.getMarkdown()).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });

    it('反过来:从写不出的段落剪切一段文字粘到别的段落 → 整篇写回,不写成两份', async () => {
      const o = await open(doc);
      unwritableAlpha(o);
      setSel(o.view, posOf(o.view, 'para'), posOf(o.view, 'para', true));
      const clip = cut(o.view);
      setSel(o.view, posOf(o.view, 'end', true));
      paste(o.view, clip);
      expect(o.view.state.doc.child(2).textContent).toBe('Charlie endpara');
      const out = o.crepe.getMarkdown();
      expect(out.split('para')).toHaveLength(2);
      expect(out).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });

    it('复制粘进写不出的段落的文字与之后另一次保存里别处删掉的文字相同:不算挪动,别处的改动照常写出', async () => {
      const o = await open(doc);
      unwritableAlpha(o);
      setSel(o.view, posOf(o.view, 'moved'), posOf(o.view, 'moved', true));
      const slice = o.view.state.selection.content();
      setSel(o.view, posOf(o.view, 'para', true));
      o.view.dispatch(o.view.state.tr.replaceSelection(slice).setMeta('uiEvent', 'paste'));
      expect(o.crepe.getMarkdown()).toBe(doc);
      const from = posOf(o.view, 'moved words');
      setSel(o.view, from, from + 'moved '.length);
      key(o.view, 'Backspace');
      expect(o.crepe.getMarkdown()).toBe('Alpha para\n\nBravo words tail\n\nCharlie end\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    // 第一百零三轮:从列表项剪切的片段带列表项上下文,粘进引用段首生成 ReplaceAroundStep(不是 ReplaceStep),挪动须同样认出
    describe('从列表项剪切粘进引用段首(带容器上下文的粘贴)', () => {
      const listDoc = '- alpha moved words here\n\n> sixteen seventeen\n';
      const unwritableAt = (o: Opened, word: string): void => {
        const schema = o.view.state.schema;
        const strike = schema.marks.strike_through!.create();
        const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
        o.view.dispatch(o.view.state.tr.insert(posOf(o.view, word, true), nodes));
        expect(o.crepe.getMarkdown()).toBe(listDoc);
        expect(o.blocks.lossy()).toBe(true);
      };
      const cutIntoQuote = (o: Opened): void => {
        setSel(o.view, posOf(o.view, 'moved'), posOf(o.view, 'words ', true));
        const clip = cut(o.view);
        setSel(o.view, posOf(o.view, 'sixteen'));
        paste(o.view, clip);
      };

      it('引用写不出:整篇写回,磁盘上仍有这段文字', async () => {
        const o = await open(listDoc);
        unwritableAt(o, 'seventeen');
        cutIntoQuote(o);
        expect(o.view.state.doc.child(1).textContent).toContain('moved words');
        expect(o.crepe.getMarkdown()).toBe(listDoc);
        expect(o.blocks.lossy()).toBe(true);
      });

      it('列表项写不出:整篇写回,不写成两份', async () => {
        const o = await open(listDoc);
        unwritableAt(o, 'here');
        cutIntoQuote(o);
        expect(o.view.state.doc.child(1).textContent).toContain('moved words');
        expect(o.crepe.getMarkdown()).toBe(listDoc);
        expect(o.blocks.lossy()).toBe(true);
      });
    });

    // 第一百零四轮审计 A 组:跨两块选中「后一块的段尾 + 下一块的段首」剪切、粘到前一块段首。前一块段首那几个词既没被删除也没被
    // 插入,只是块边界挪到了它前面 —— 落进了写不出的后一块;按块写回时前一块按编辑器写出(已没有它)、后一块按原文写回(也没有它)
    describe('跨块剪切粘到前一块段首:块边界挪过的文字进了写不出的块,整篇写回不丢', () => {
      const cases = [
        { name: '列表项 + 标题', doc: '- lost words\n\n# title here\n\nTail end\n', first: 'words', second: 'title lost here.' },
        { name: '段落 + 段落', doc: 'lost words\n\ntitle here\n\nTail end\n', first: 'words', second: 'title lost here.' },
      ];
      /** 第二块末尾的「.」加斜体(标点紧挨字母的强调写不出),再在 Tail end 末尾打 X 写出一次。 */
      const prepare = async (doc: string): Promise<{ o: Opened; saved: string }> => {
        const o = await open(doc);
        const schema = o.view.state.schema;
        o.view.dispatch(o.view.state.tr.insert(posOf(o.view, 'here', true), schema.text('.', [schema.marks.emphasis!.create()])));
        expect(o.crepe.getMarkdown()).toBe(doc);
        expect(o.blocks.lossy()).toBe(true);
        setSel(o.view, posOf(o.view, 'end', true));
        typeText(o.view, 'X');
        const saved = doc.replace('Tail end', 'Tail endX');
        expect(o.crepe.getMarkdown()).toBe(saved);
        return { o, saved };
      };
      const cutAcross = (o: Opened): { html: string; text: string } => {
        setSel(o.view, posOf(o.view, 'words'), posOf(o.view, 'title ', true));
        return cut(o.view);
      };
      const pasteAtLost = (o: Opened, clip: { html: string; text: string }, c: (typeof cases)[number]): void => {
        setSel(o.view, posOf(o.view, 'lost'));
        paste(o.view, clip);
        expect(o.view.state.doc.child(0).textContent).toBe(c.first);
        expect(o.view.state.doc.child(1).textContent).toBe(c.second);
      };

      it.each(cases)('$name:剪切后粘贴再写出 → 整篇写回最近写出的内容,磁盘上仍有 lost', async (c) => {
        const { o, saved } = await prepare(c.doc);
        pasteAtLost(o, cutAcross(o), c);
        const out = o.crepe.getMarkdown();
        expect(out).toContain('lost');
        expect(out).toBe(saved);
        expect(o.blocks.lossy()).toBe(true);
      });

      it.each(cases)('$name:剪切与粘贴之间写出过一次 → 同样不丢', async (c) => {
        const { o, saved } = await prepare(c.doc);
        const clip = cutAcross(o);
        o.crepe.getMarkdown();
        pasteAtLost(o, clip, c);
        const out = o.crepe.getMarkdown();
        expect(out).toContain('lost');
        expect(out.split('lost')).toHaveLength(2);
        expect(out).toBe(saved);
      });
    });

    it('复制(不是剪切)一段文字粘进写不出的段落:别处没少,按块写回,别处的改动照常写出', async () => {
      const o = await open(doc);
      unwritableAlpha(o);
      setSel(o.view, posOf(o.view, 'moved'), posOf(o.view, 'words', true));
      const slice = o.view.state.selection.content();
      setSel(o.view, posOf(o.view, 'para', true));
      o.view.dispatch(o.view.state.tr.replaceSelection(slice).setMeta('uiEvent', 'paste'));
      setSel(o.view, posOf(o.view, 'end', true));
      typeText(o.view, 'X');
      expect(o.crepe.getMarkdown()).toBe('Alpha para\n\nBravo moved words tail\n\nCharlie endX\n');
      expect(o.blocks.lossy()).toBe(true);
    });

    // 第一百零五轮审计 A 组 1:挪进写不出的块 → 整篇写回;之后(下一期间)在那一块里接着逐字打字,打出的字含挪进来的那几个字
    // (` removed` 含 `moved`)。整篇写回不换原文 / 锚定,守护的比较跨了两期间,不能再按这期间的打字放过
    it('整篇写回后在写不出的段落里接着逐字打字(打出的字含挪进来的字):仍整篇写回,挪进来的文字不丢', async () => {
      const o = await open(doc);
      unwritableAlpha(o);
      setSel(o.view, posOf(o.view, 'moved'), posOf(o.view, 'moved ', true));
      const clip = cut(o.view);
      setSel(o.view, posOf(o.view, 'para', true));
      paste(o.view, clip);
      expect(o.crepe.getMarkdown()).toBe(doc);
      setSel(o.view, posOf(o.view, 'para', true));
      typeText(o.view, ' removed');
      expect(o.view.state.doc.child(1).textContent).toBe('Bravo words tail');
      expect(o.crepe.getMarkdown()).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
      setSel(o.view, posOf(o.view, 'end', true));
      typeText(o.view, 'X');
      expect(o.crepe.getMarkdown()).toBe(doc);
      expect(o.blocks.lossy()).toBe(true);
    });
  });

  // 第一百零五轮审计 A 组 2:读回整篇输出时,有的内容在编辑器里是不含文字的原子节点、读回却成了文字(脚注引用的定义被删掉
  // → `[^1]` 是普通文字;引用式链接 / 图片的定义没了同理)。只在输出读回里出现的二元组不是用户的文字,不算重复;原子节点两侧的
  // 文字不连成二元组(读回时中间隔着 `[^1]`)
  describe('写不出期间删掉脚注定义:脚注引用读回成文字不算重复,别处的改动照常写出', () => {
    it.each([
      { name: '引用后有空格', ref: 'Ref[^1] here' },
      { name: '引用紧贴前后文字', ref: 'Ref[^1]here' },
    ])('$name', async ({ ref }) => {
      const doc = `Alpha para\n\n${ref}\n\n[^1]: note text\n\nCharlie end\n`;
      const o = await open(doc);
      const schema = o.view.state.schema;
      const strike = schema.marks.strike_through!.create();
      const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
      o.view.dispatch(o.view.state.tr.insert(posOf(o.view, 'Alpha'), nodes));
      expect(o.crepe.getMarkdown()).toBe(doc);
      let [from, to] = [-1, -1];
      o.view.state.doc.forEach((n, p) => {
        if (n.type.name === 'footnote_definition') [from, to] = [p, p + n.nodeSize];
      });
      o.view.dispatch(o.view.state.tr.delete(from, to));
      setSel(o.view, posOf(o.view, 'end', true));
      typeText(o.view, 'X');
      expect(o.crepe.getMarkdown()).toBe(`Alpha para\n\n${ref}\n\nCharlie endX\n`);
      expect(o.blocks.lossy()).toBe(true);
    });
  });
});

// 第九十五轮审计 B 组 3:硬换行紧挨软换行(在软换行前 / 后按 Shift+Enter)写成空行把段落拆开;行首硬换行写成行尾两空格(空行)
describe('硬换行紧挨软换行:照常保存', () => {
  it('软换行前(上一行末尾)按 Shift+Enter:写成硬换行,行首的软换行不写', async () => {
    const o = await open('Soft\nwrapped line\n');
    setSel(o.view, posOf(o.view, 'Soft', true));
    key(o.view, 'Enter', { shift: true });
    const { out, back } = save(o);
    expect(out).toBe('Soft\\\nwrapped line\n');
    expect(types(back)).toEqual(['paragraph', 'text', 'hardbreak', 'text']);
  });

  it('全文硬换行是行尾两空格、在软换行后(下一行行首)按 Shift+Enter:行首的硬换行写 `\\`', async () => {
    const o = await open('Hard  \nbreak\n\nSoft\nwrapped line\n');
    setSel(o.view, posOf(o.view, 'wrapped'));
    key(o.view, 'Enter', { shift: true });
    const { out, back } = save(o);
    expect(out).toBe('Hard  \nbreak\n\nSoft\n\\\nwrapped line\n');
    expect(back.childCount).toBe(2);
  });
});

// 第九十五轮审计 B 组 4:Milkdown 7.23.0 的 text 处理器对以空白结尾的文字原样返回、不转义,段首的块标记读回成列表 / 引用 / 标题
//(7.23.1 起一律走 state.safe,随升级修复;回归规范)
describe('段首是块标记、后接加粗:块标记转义,读回仍是段落', () => {
  it.each([
    ['1. a ', '1\\. a '],
    ['2) a ', '2\\) a '],
    ['- a ', '\\- a '],
    ['+ a ', '\\+ a '],
    ['> a ', '\\> a '],
    ['# a ', '\\# a '],
    ['### a ', '\\### a '],
  ])('`x %s**bo**` 删掉 `x `', async (marker, escaped) => {
    const o = await open(`x ${marker}**bo**\n`);
    setSel(o.view, posOf(o.view, 'x '), posOf(o.view, 'x ', true));
    key(o.view, 'Backspace');
    const { out, back } = save(o);
    expect(out).toBe(`${escaped}**bo**\n`);
    expect(topTypes(back)).toEqual(['paragraph']);
  });

  it('软换行后的行首同样转义', async () => {
    const o = await open('p\nx - a **bo**\n');
    setSel(o.view, posOf(o.view, 'x '), posOf(o.view, 'x ', true));
    key(o.view, 'Backspace');
    const { out, back } = save(o);
    expect(out).toBe('p\n\\- a **bo**\n');
    expect(topTypes(back)).toEqual(['paragraph']);
  });
});

// 第九十五轮审计 B 组 5:Delete 把 HTML 块并到上一段末尾,写成 `para<div>hi</div>` 读回成行内 HTML
describe('HTML 块前面有行内内容', () => {
  it('上一段末尾按 Delete 并入 HTML 块:之间写空行,HTML 块不变', async () => {
    const o = await open('para\n\n<div>hi</div>\n');
    setSel(o.view, posOf(o.view, 'para', true));
    key(o.view, 'Delete');
    const { out, back } = save(o);
    expect(out).toBe('para\n\n<div>hi</div>\n');
    expect(back.child(1).firstChild!.attrs.value).toBe('<div>hi</div>');
  });

  it('HTML 块夹在两段文字之间:前后都写空行', async () => {
    const o = await open('para\n\n<div>hi</div>\n\nmore\n');
    setSel(o.view, posOf(o.view, 'para', true));
    key(o.view, 'Delete');
    setSel(o.view, posOf(o.view, 'more'));
    key(o.view, 'Backspace');
    expect(save(o).out).toBe('para\n\n<div>hi</div>\n\nmore\n');
  });

  it('HTML 块开头按 Shift+Enter(前面多一个硬换行):硬换行写不出、不写,HTML 块不变', async () => {
    const o = await open('para\n\n<div>\nhi\n</div>\n');
    o.view.state.doc.forEach((n, p) => {
      if (n.firstChild?.type.name === 'html') setSel(o.view, p + 1);
    });
    key(o.view, 'Enter', { shift: true });
    expect(save(o).out).toBe('para\n\n<div>\nhi\n</div>\n');
  });

  it('单个行内 HTML 标签在段中照旧同段', async () => {
    const o = await open('a <div> b\n');
    setSel(o.view, posOf(o.view, ' b', true));
    typeText(o.view, 'c');
    expect(save(o).out).toBe('a <div> bc\n');
  });
});

/** 文档里有带标记的 `name` 节点。 */
function hasMarked(doc: PmNode, name: string): boolean {
  let found = false;
  doc.descendants((n) => {
    if (n.type.name === name && n.marks.length > 0) found = true;
  });
  return found;
}

// 第九十六轮审计 B 组(结构模糊测试广扫):以下各类此前整段写不出(报告写不出、改动不落盘)
describe('标记盖住非文字节点 / 紧凑项里的块 / 标题里的换行:照常保存', () => {
  it.each([
    ['加粗', 'b', '**wrapped line**'],
    ['斜体', 'i', '*wrapped line*'],
  ])('选区边缘落在软换行上时%s:换行写在标记外', async (_label, k, written) => {
    const o = await open('Soft\nwrapped line\nthird\n\nOther para.\n');
    setSel(o.view, posOf(o.view, 'wrapped'), posOf(o.view, 'third'));
    key(o.view, k, { mod: true });
    expect(hasMarked(o.view.state.doc, 'hardbreak')).toBe(true); // 选区末端的软换行带上了标记
    expect(save(o).out).toBe(`Soft\n${written}\nthird\n\nOther para.\n`);
  });

  it('行内代码盖住引用里的软换行(全选两行 ⌘E):代码在换行处断开', async () => {
    const o = await open('> quote line\n> more\n\nOther para.\n');
    setSel(o.view, posOf(o.view, 'quote'), posOf(o.view, 'more', true));
    key(o.view, 'e', { mod: true });
    expect(save(o).out).toBe('> `quote line`\n> `more`\n\nOther para.\n');
  });

  it('行内代码盖住图片 / 行内 HTML / 公式:这些照常写出,代码在其两侧断开', async () => {
    const o = await open('Img ![a](a.png) and <kbd>K</kbd> and $x$ end\n');
    setSel(o.view, posOf(o.view, 'Img'), posOf(o.view, ' end', true));
    key(o.view, 'e', { mod: true });
    const { out, back } = save(o);
    expect(out).toContain('![a](a.png)');
    expect(out).toContain('<kbd>');
    expect(out).toContain('$x$');
    expect(types(back)).toEqual(expect.arrayContaining(['image', 'html', 'math_inline']));
  });

  it.each([
    ['加粗', 'b', '**Para**', '**After**'],
    ['斜体', 'i', '*Para*', '*After*'],
  ])('%s盖住 HTML 块(全选):HTML 块原样写在标记外', async (_label, k, para, after) => {
    const html = '<div align="center">\n  <b>hi</b>\n</div>';
    const o = await open(`Para\n\n${html}\n\nAfter\n`);
    setSel(o.view, 1, o.view.state.doc.content.size - 1);
    key(o.view, k, { mod: true });
    expect(hasMarked(o.view.state.doc, 'html')).toBe(true);
    const { out, back } = save(o);
    expect(out).toBe(`${para}\n\n${html}\n\n${after}\n`);
    expect(back.child(1).firstChild!.attrs.value).toBe(html);
  });

  it('段落里文字与 HTML 块一起加粗:标记在 HTML 块处断开,HTML 块前后空行', async () => {
    const o = await open('para\n\n<div>hi</div>\n\nmore\n');
    setSel(o.view, posOf(o.view, 'para', true));
    key(o.view, 'Delete'); // HTML 块并到上一段末尾
    setSel(o.view, posOf(o.view, 'para'), posOf(o.view, 'para', true) + 1);
    key(o.view, 'b', { mod: true });
    expect(save(o).out).toBe('**para**\n\n<div>hi</div>\n\nmore\n');
  });

  it('紧凑列表项里两个引用变成相邻(拖动 / 粘贴):之间空行,读回仍是两个引用', async () => {
    const o = await open('- a\n  > q1\n- b\n');
    const { schema } = o.view.state;
    const quote = schema.nodes.blockquote!.create(null, schema.nodes.paragraph!.create(null, schema.text('q2')));
    o.view.dispatch(o.view.state.tr.insert(posOf(o.view, 'q1', true) + 2, quote));
    const { out, back } = save(o);
    expect(out).toBe('- a\n  > q1\n\n  > q2\n- b\n');
    expect(types(back.firstChild!.firstChild!).filter((t) => t === 'blockquote')).toHaveLength(2);
  });

  it('紧凑列表项里段落末尾是 HTML 块、后接子列表:之间空行,子列表不被并进 HTML 块', async () => {
    const o = await open('- a\n  - sub\n- b\n');
    o.view.dispatch(o.view.state.tr.insert(posOf(o.view, 'a', true), o.view.state.schema.nodes.html!.create({ value: '<div>\nh\n</div>' })));
    const { out, back } = save(o);
    expect(out).toBe('- a\n\n  <div>\n  h\n  </div>\n\n  - sub\n- b\n');
    expect(back.firstChild!.firstChild!.lastChild!.type.name).toBe('bullet_list');
  });

  it.each([
    ['### Title\n', '### Titlea b\n'],
    ['## Title\n', '## Titlea b\n'],
  ])('标题文字里有换行(`%s` 末尾插入 `a\\nb`):换行写成空格,仍是标题', async (doc, written) => {
    const o = await open(doc);
    o.view.dispatch(o.view.state.tr.insertText('a\nb', posOf(o.view, 'Title', true)));
    const { out, back } = save(o);
    expect(out).toBe(written);
    expect(back.firstChild!.type.name).toBe('heading');
  });

  it('二级标题文字以换行结尾:不丢标题', async () => {
    const o = await open('## Sec\n\nafter\n');
    o.view.dispatch(o.view.state.tr.insertText('on\n', posOf(o.view, 'Sec', true)));
    const { back } = save(o);
    expect(back.firstChild!.type.name).toBe('heading');
    expect(back.firstChild!.attrs.level).toBe(2);
  });
});

describe('有序列表增删项 / 缩进后编号连续(第一百六十一轮 B 组 2)', () => {
  it.each([
    ['中间插入项', '1. alpha\n2. beta\n3. gamma\n', '1. alpha\n2. new\n3. beta\n4. gamma\n'],
    ['起始 9 插项(编号变宽)', '9. alpha\n10. beta\n', '9. alpha\n10. new\n11. beta\n'],
    ['`)` 分隔符', '1) alpha\n2) beta\n', '1) alpha\n2) new\n3) beta\n'],
    ['未改的项内文字逐字保留(`__粗__`、行尾两空格硬换行)', '1. alpha\n2. __beta__  \n   line\n', '1. alpha\n2. new\n3. __beta__  \n   line\n'],
  ])('%s:alpha 末尾回车输入 new', async (_label, doc, want) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'alpha', true));
    key(o.view, 'Enter');
    typeText(o.view, 'new');
    expect(save(o).out).toBe(want);
  });

  // 第一百六十二轮 A1:编号变宽 / 变窄后内容列跟着变,原文按旧内容列缩进的续行(第二段、围栏代码块、子列表)须同步增减行首
  // 对齐空格,否则脱离该项、读回结构不同 → 整表 remark 重写(未改项丢转义、续行缩进变样)
  it.each([
    [
      '9→10:续行段落(审计复现,未改项 `b\\_c` 逐字)',
      '1. alpha\n2. b\\_c *a* and _b_\n3. c\n4. d\n5. e\n6. f\n7. g\n8. h\n9. last\n\n   second para\n',
      '1. alpha\n2. new\n3. b\\_c *a* and _b_\n4. c\n5. d\n6. e\n7. f\n8. g\n9. h\n10. last\n\n    second para\n',
    ],
    [
      '9→10:围栏代码块',
      '8. alpha\n9. b\\_c\n   ```js\n   x  =  1\n   ```\n',
      '8. alpha\n9. new\n10. b\\_c\n    ```js\n    x  =  1\n    ```\n',
    ],
    [
      '9→10:嵌套子列表',
      '8. alpha\n9. b\\_c\n   * sub _s_\n     more\n',
      '8. alpha\n9. new\n10. b\\_c\n    * sub _s_\n      more\n',
    ],
    ['99→100:续行段落', '98. alpha\n99. b\\_c\n\n    para\n', '98. alpha\n99. new\n100. b\\_c\n\n     para\n'],
    [
      '99→100:围栏代码块',
      '98. alpha\n99. b\\_c\n    ~~~\n    code\n    ~~~\n',
      '98. alpha\n99. new\n100. b\\_c\n     ~~~\n     code\n     ~~~\n',
    ],
    ['99→100:嵌套子列表', '98. alpha\n99. b\\_c\n    1) sub\n', '98. alpha\n99. new\n100. b\\_c\n     1) sub\n'],
    // 第一百六十三轮 A1 #2:此前写成 `9. new\n10. b\_c`(未改项的项前缩进被去掉)
    [
      '列表整体缩进 2 格 9→10:续行段落(未改项与新项都照列表缩进)',
      '  8. alpha\n  9. b\\_c\n\n     para\n',
      '  8. alpha\n  9. new\n  10. b\\_c\n\n      para\n',
    ],
    // 第一百六十三轮 A1 #1:代码块里只有空白的行(达到旧内容列的部分以外是代码内容)同样同步;短于内容列的空白行不动
    [
      '9→10:围栏代码里有只含空白的行',
      '8. alpha\n9. b\\_c\n\n   ```\n   x\n      \n  \n   y\n   ```\n',
      '8. alpha\n9. new\n10. b\\_c\n\n    ```\n    x\n       \n  \n    y\n    ```\n',
    ],
    [
      '9→10:缩进代码里有只含空白的行',
      '8. alpha\n9. b\\_c\n\n       x\n         \n       y\n',
      '8. alpha\n9. new\n10. b\\_c\n\n        x\n          \n        y\n',
    ],
    ['首行空的项 9→10','8. alpha\n9.\n   para\n', '8. alpha\n9. new\n10.\n    para\n'],
    [
      '对不齐(续行用制表符缩进)→ 不重排编号,未改的项逐字(宁可编号重复也不整表重写)',
      '98. alpha\n99. b\\_c\n\n\tpara\n',
      '98. alpha\n99. new\n99. b\\_c\n\n\tpara\n',
    ],
  ])('%s:alpha 末尾回车输入 new', async (_label, doc, want) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'alpha', true));
    key(o.view, 'Enter');
    typeText(o.view, 'new');
    expect(save(o).out).toBe(want);
  });

  it('删项 10→9(编号变窄):续行段落减少对齐空格', async () => {
    const o = await open('8. alpha\n9. beta\n10. gamma\n\n    para\n');
    setSel(o.view, posOf(o.view, 'alpha', true), posOf(o.view, 'beta', true));
    key(o.view, 'Backspace');
    expect(save(o).out).toBe('8. alpha\n9. gamma\n\n   para\n');
  });

  it('删项 10→9:围栏代码里只含空白的行同步减少对齐空格(第一百六十三轮 A1 #1)', async () => {
    const o = await open('8. alpha\n9. beta\n10. gamma\n\n    ```\n    x\n       \n    y\n    ```\n');
    setSel(o.view, posOf(o.view, 'alpha', true), posOf(o.view, 'beta', true));
    key(o.view, 'Backspace');
    expect(save(o).out).toBe('8. alpha\n9. gamma\n\n   ```\n   x\n      \n   y\n   ```\n');
  });

  it('整体缩进 2 格的无序列表插项:新项照列表缩进,后面未改的项逐字(第一百六十三轮 A1 #2)', async () => {
    // 新项若从行首写,`  - beta` 缩进达到新项内容列 2 → 成为新项的子项
    const o = await open('  - alpha\n  - b\\_c\n');
    setSel(o.view, posOf(o.view, 'alpha', true));
    key(o.view, 'Enter');
    typeText(o.view, 'new');
    expect(save(o).out).toBe('  - alpha\n  - new\n  - b\\_c\n');
  });

  it.each([
    ['无序', '- alpha\n - b\\_c\n  - c\\_d\n', '- alpha\n - b\\_c\n - new\n  - c\\_d\n'],
    ['有序', '1. alpha\n  2. b\\_c\n   3. c\\_d\n', '1. alpha\n  2. b\\_c\n  3. new\n   4. c\\_d\n'],
  ])('%s:各项缩进不一时插项,新项照前一项缩进,后面缩进更多的未改项不成为它的子项、逐字(第一百六十四轮 A2 #2)', async (_l, doc, want) => {
    // 新项若按首项缩进(0 格)写,`  - c` / `   4. c` 缩进达到新项内容列 → 成为新项的子项,读回不同 → 整表 remark 重写(丢 `\_`)
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'b_c', true));
    key(o.view, 'Enter');
    typeText(o.view, 'new');
    expect(save(o).out).toBe(want);
  });

  it.each([
    ['无序', '  - alpha\n\n    para\n  - beta\n', '  - **alpha**\n\n    **para**\n  - **beta**\n'],
    ['有序', '  1. alpha\n\n     para\n  2. beta\n', '  1. **alpha**\n\n     **para**\n  2. **beta**\n'],
  ])('%s:整体缩进的列表全部项都改且项内有续行(全选 ⌘B):续行同样照块前缩进写,能保存(第一百六十四轮 A2 #3)', async (_l, doc, want) => {
    const o = await open(doc);
    setSel(o.view, 1, o.view.state.doc.content.size - 1);
    key(o.view, 'b', { mod: true });
    expect(save(o).out).toBe(want);
  });

  it('删掉中间项 → 后面的项顺次前移', async () => {
    const o = await open('1. alpha\n2. beta\n3. gamma\n');
    setSel(o.view, posOf(o.view, 'alpha', true), posOf(o.view, 'beta', true));
    key(o.view, 'Backspace');
    expect(save(o).out).toBe('1. alpha\n2. gamma\n');
  });

  it('Tab 把中间项缩进成子项 → 外层后面的项顺次前移', async () => {
    const o = await open('1. alpha\n2. beta\n3. gamma\n');
    setSel(o.view, posOf(o.view, 'beta', true));
    key(o.view, 'Tab');
    expect(save(o).out).toMatch(/^1\. alpha\n {3}1\. beta\n2\. gamma\n$/);
  });

  it('⇧Tab 把子项提到外层 → 外层后面的项顺次后移', async () => {
    const o = await open('1. alpha\n   1. sub\n2. beta\n');
    setSel(o.view, posOf(o.view, 'sub', true));
    key(o.view, 'Tab', { shift: true });
    expect(save(o).out).toBe('1. alpha\n2. sub\n3. beta\n');
  });

  it('全同编号(`1. 1. 1.`)插项 → 仍全同', async () => {
    const o = await open('1. alpha\n1. beta\n1. gamma\n');
    setSel(o.view, posOf(o.view, 'alpha', true));
    key(o.view, 'Enter');
    typeText(o.view, 'new');
    expect(save(o).out).toBe('1. alpha\n1. new\n1. beta\n1. gamma\n');
  });

  it('原文编号本就不连续 → 未改的项保留原编号', async () => {
    const o = await open('1. alpha\n5. beta\n');
    setSel(o.view, posOf(o.view, 'beta', true));
    typeText(o.view, 'Z');
    expect(save(o).out).toBe('1. alpha\n5. betaZ\n');
  });
});

describe('整体缩进(1–3 格)的块改动后照原缩进写(第一百六十四轮 A2 #1)', () => {
  it.each([
    [
      '围栏代码',
      'Intro\n\n  ```python\n  def f():\n      return 1\n  ```\n',
      'return 1',
      'Intro\n\n  ```python\n  def f():\n      return 12\n  ```\n',
    ],
    ['mermaid', 'Intro\n\n   ```mermaid\n   graph TD\n     A-->B\n   ```\n', 'A-->B', 'Intro\n\n   ```mermaid\n   graph TD\n     A-->B2\n   ```\n'],
    ['公式块', 'Intro\n\n  $$\n  a =\n    b\n  $$\n', '  b', 'Intro\n\n  $$\n  a =\n    b2\n  $$\n'],
  ])('%s:代码行保留缩进(此前内容行从 0 列写,读回少了块前缩进的空格)', async (_l, doc, at, want) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, at, true));
    typeText(o.view, '2');
    expect(save(o).out).toBe(want);
  });

  /** 把第 `src` 个顶层块移到第 `dest` 个之前(同 ⌥↑↓ 的整块替换)。 */
  function moveBlock(o: Opened, src: number, dest: number): void {
    const doc = o.view.state.doc;
    const starts: number[] = [];
    doc.forEach((_n, pos) => starts.push(pos));
    const at = (j: number): number => (j < starts.length ? starts[j]! : doc.content.size);
    const node = doc.child(src);
    const tr = o.view.state.tr.insert(at(dest), node);
    o.view.dispatch(tr.delete(tr.mapping.map(at(src)), tr.mapping.map(at(src) + node.nodeSize)));
  }

  it('缩进的围栏代码原样移到别处:连同块前缩进写出,代码行不多出缩进', async () => {
    const o = await open('Intro\n\n  ```py\n  def f():\n      return 1\n  ```\n\nOutro\n');
    moveBlock(o, 1, 3);
    expect(save(o).out).toBe('Intro\n\nOutro\n\n  ```py\n  def f():\n      return 1\n  ```\n');
  });

  it('缩进的围栏代码移到列表后:不原样接(会并进列表项),按 remark 从 0 列写', async () => {
    const o = await open('- a\n\nIntro\n\n  ```py\n  def f():\n      return 1\n  ```\n');
    moveBlock(o, 2, 1);
    expect(save(o).out).toBe('- a\n\n```py\ndef f():\n    return 1\n```\n\nIntro\n');
  });

  it('带 meta 的缩进围栏移到列表后:去掉块前缩进原样写,info 串 meta 与 ~~~~ 不丢(第一百六十五轮 A1 #1)', async () => {
    const o = await open('- a\n\nIntro\n\n  ~~~~js {1,3} title="app.js"\n  y\n    z\n  ~~~~\n');
    moveBlock(o, 2, 1);
    expect(save(o).out).toBe('- a\n\n~~~~js {1,3} title="app.js"\ny\n  z\n~~~~\n\nIntro\n');
  });

  // 第一百六十六轮 A1:内容行用 tab 缩进 —— 开栏缩进 N 时按列去掉至多 N 列(tab 按 4 列制表位展开,去掉一部分剩下的列读成空格)
  it.each([
    ['列表宿主,tab 行', '- a\n\nIntro\n\n  ```py\n\tx\n  ```\n', '- a\n\n```py\n  x\n```\n\nIntro\n'],
    ['列表宿主,空格 + tab 行', '- a\n\nIntro\n\n  ```py\n \tx\n  ```\n', '- a\n\n```py\n  x\n```\n\nIntro\n'],
    ['脚注定义宿主', 'T[^1]\n\n[^1]: n\n\nIntro\n\n  ```py\n\tx\n  ```\n', 'T[^1]\n\n[^1]: n\n\n```py\n  x\n```\n\nIntro\n'],
    ['公式块', '- a\n\nIntro\n\n  $$\n\tx\n  $$\n', '- a\n\n$$\n  x\n$$\n\nIntro\n'],
  ])('tab 缩进内容行的缩进围栏移到列表 / 脚注定义后(%s):按列去掉块前缩进,读回内容不变', async (_l, doc, want) => {
    const o = await open(doc);
    const code = o.view.state.doc.child(doc.startsWith('T') ? 3 : 2);
    expect(code.textContent).toBe('  x');
    moveBlock(o, doc.startsWith('T') ? 3 : 2, doc.startsWith('T') ? 2 : 1);
    const { out } = save(o);
    expect(out).toBe(want);
    expect(o.blocks.lossy()).toBe(false);
    expect(equivalentBlock(o.parse(out), o.view.state.doc)).toBe(true);
  });

  it('tab 部分去掉后其余空白原样:` \\t\\tx` 去 2 列 → 两个空格 + 原 tab', async () => {
    const o = await open('- a\n\nIntro\n\n  ```\n \t\tx\n  ```\n');
    moveBlock(o, 2, 1);
    expect(save(o).out).toBe('- a\n\n```\n  \tx\n```\n\nIntro\n');
  });

  it('缩进的 HTML 块移到列表后:缩进是 HTML 原文的一部分,怎么写都会并进列表项 → 报告写不出、写回原文', async () => {
    const doc = '- a\n\nIntro\n\n  <div>\n    <b>in</b>\n  </div>\n';
    const o = await open(doc);
    moveBlock(o, 2, 1);
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossy()).toBe(true);
  });

  // 第 292 轮 A1(structure-edit-fuzz FUZZ_SEED=292 round 185):整体缩进的列表变成紧跟列表(中间的块删掉 / 变成列表、或移过去),
  // 此前一律 remark 重写,未触及的列表里 `\_`、`&copy;`、`__x__` 写法被改
  it.each([
    ['有序列表(含续行段)紧跟无序列表', '- a\n\nIntro\n\n  9. b\\_c &copy; *x*\n  10. ten\n\n      more\n', '- a\n\n9. b\\_c &copy; *x*\n10. ten\n\n    more\n'],
    ['无序列表紧跟符号不同的无序列表', '- a\n\nIntro\n\n  * b\\_c &copy; __x__\n  * two\n', '- a\n\n* b\\_c &copy; __x__\n* two\n'],
    ['有序列表紧跟脚注定义', 'T[^1]\n\n[^1]: n\n\nIntro\n\n  1) b\\_c\n  2) two\n', 'T[^1]\n\n[^1]: n\n\n1) b\\_c\n2) two\n'],
  ])('删掉中间的段落,整体缩进的%s:去掉块前缩进原样写,未触及的写法不变', async (_l, doc, want) => {
    const o = await open(doc);
    const at = doc.startsWith('T') ? 2 : 1;
    const tr = o.view.state.tr;
    let pos = 0;
    for (let i = 0; i < at; i += 1) pos += o.view.state.doc.child(i).nodeSize;
    o.view.dispatch(tr.delete(pos, pos + o.view.state.doc.child(at).nodeSize));
    expect(save(o).out).toBe(want);
  });

  it('整体缩进的列表移到列表后,去掉块前缩进读回不同(tab 缩进的项内代码):改走 remark,读回等价', async () => {
    const o = await open('- a\n\nIntro\n\n  1. x\n\n  \t    code\n');
    moveBlock(o, 2, 1);
    // 原文 `code` 在第 8 列、项内容列 5 → 项里的段落;按列去掉 2 列后 tab 在 0 列展开到第 4 列,成了项里的缩进代码
    expect(save(o).out).toBe('- a\n\n1. x\n\n   code\n\nIntro\n');
  });

  it('等价检查逐字比较代码块内容:只差缩进 / 首尾空白的代码块不等价', async () => {
    const o = await open('```\n  x\n```\n\n```\nx\n```\n');
    const [a, b] = [o.view.state.doc.child(0), o.view.state.doc.child(1)];
    expect(a.textContent).toBe('  x');
    expect(equivalentBlock(a, b)).toBe(false);
  });
});

describe('列表 / 脚注定义后紧接的缩进围栏原地未动:逐字保留(第一百六十五轮 A1 #1)', () => {
  it.each([
    ['有序列表 + 带 meta 的围栏', '1. step one\n\n  ```js {1,3} title="app.js"\n  const x = 1;\n  ```\n', 'one'],
    ['无序列表 + ~~~~ 围栏', '- step one\n\n ~~~~ js title=x\n x\n ~~~~\n', 'one'],
    ['脚注定义 + 带 meta 的围栏', 'Text[^1]\n\n[^1]: note one\n\n  ```js title=x\n  y\n  ```\n', 'note one'],
    ['有序列表 + $$ 公式块', '1. step one\n\n  $$\n  a =\n    b\n  $$\n', 'one'],
  ])('%s:只改列表 / 脚注里的字,后面的块逐字不变(此前被 remark 重写,info 串 meta、围栏写法、缩进丢失)', async (_l, doc, at) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, at, true));
    typeText(o.view, 'Z');
    const i = doc.indexOf(at) + at.length;
    expect(save(o).out).toBe(`${doc.slice(0, i)}Z${doc.slice(i)}`);
  });

  it('带 meta 的围栏块内拼不成(未改行有行尾空白):沿用原文开栏 / 闭栏行只换内容', async () => {
    const o = await open('```js {1,3} title="app.js"\na\nb   \n~~~\n```\n');
    setSel(o.view, posOf(o.view, 'a', true));
    typeText(o.view, 'Z');
    expect(save(o).out).toBe('```js {1,3} title="app.js"\naZ\nb   \n~~~\n```\n');
  });

  it('带 meta 的围栏改了语言:只换 info 串第一个词,meta 保留', async () => {
    const o = await open('Intro\n\n```js title=x\ny\n```\n');
    let at = -1;
    o.view.state.doc.forEach((n, p) => {
      if (n.type.name === 'code_block') at = p;
    });
    o.view.dispatch(o.view.state.tr.setNodeAttribute(at, 'language', 'ts'));
    expect(save(o).out).toBe('Intro\n\n```ts title=x\ny\n```\n');
  });

  it('带 meta 的围栏内容里出现闭合围栏(原围栏写不出):报告写不出、写回原文,不经 remark 静默丢 meta', async () => {
    const doc = '```js title=x\ny\n```\n';
    const o = await open(doc);
    o.view.dispatch(o.view.state.tr.insertText('\n```', posOf(o.view, 'y', true)));
    expect(o.crepe.getMarkdown()).toBe(doc);
    expect(o.blocks.lossy()).toBe(true);
  });
});

describe('缩进围栏块内拼接不成时保持块前缩进(第一百六十五轮 A1 #2)', () => {
  it.each([
    ['LF', 'Intro\n\n  ```py\n  a\n  b   \n  ```\n', 'Intro\n\n  ```py\n  aZ\n  b   \n  ```\n'],
    ['含空行', 'Intro\n\n  ```py\n  a\n\n  b   \n  ```\n', 'Intro\n\n  ```py\n  aZ\n\n  b   \n  ```\n'],
    ['CRLF', 'Intro\r\n\r\n  ```py\r\n  a\r\n\r\n  b   \r\n  ```\r\n', 'Intro\r\n\r\n  ```py\r\n  aZ\r\n\r\n  b   \r\n  ```\r\n'],
  ])('%s:未改代码行与闭合围栏不左移到 0 列', async (_l, doc, want) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'a', true));
    typeText(o.view, 'Z');
    expect(save(o).out).toBe(want);
  });
});

// 代码块内 CodeMirror 按 `\n` 存、与 ProseMirror 按「块起点 + CodeMirror 位置」换算(Crepe forwardUpdate / forwardUnfocused):
// 代码块文本留着 remark 保留的 `\r` 时第 n 行偏 n-1 个字符 —— CRLF 文件在代码块第 3 行打字落到 `\r` 与 `\n` 之间,保存出多一行
describe('CRLF / CR 文件的代码块:块内文本按 LF 存,按 CodeMirror 位置改动落在原处', () => {
  it.each([
    ['CRLF', '# T\r\n\r\n```js\r\nl1\r\nl2\r\nl3\r\n```\r\n\r\nend\r\n', '# T\r\n\r\n```js\r\nl1\r\nl2\r\nlZ3\r\n```\r\n\r\nend\r\n'],
    ['LF', '# T\n\n```js\nl1\nl2\nl3\n```\n\nend\n', '# T\n\n```js\nl1\nl2\nlZ3\n```\n\nend\n'],
  ])('%s', async (_l, doc, want) => {
    const o = await open(doc);
    let start = -1;
    let text = '';
    o.view.state.doc.descendants((n, pos) => {
      if (n.type.name === 'code_block') {
        start = pos + 1;
        text = n.textContent;
      }
    });
    expect(text).toBe('l1\nl2\nl3');
    // CodeMirror 位置 7 = 第 3 行 `l` 之后
    o.view.dispatch(o.view.state.tr.insertText('Z', start + 7));
    expect(save(o).out).toBe(want);
  });
});

// 引用 / 列表里含代码块时原地改字的平铺文本(mdFlat)取 mdast 代码值:须同样按 LF,否则与文档对不上、整块交给 remark 重写
it('CRLF 文件:引用里含代码块,改段落文字只差那一个字(惰性续行不补 `>`)', async () => {
  const doc = '> para word\r\nlazy line\r\n>\r\n> ```js\r\n> x\r\n> y\r\n> ```\r\n';
  const o = await open(doc);
  setSel(o.view, posOf(o.view, 'word'));
  typeText(o.view, 'Q');
  expect(save(o).out).toBe('> para Qword\r\nlazy line\r\n>\r\n> ```js\r\n> x\r\n> y\r\n> ```\r\n');
});

// 文字节点的解析值去掉了反斜杠转义,此前逐字对位对不上 → 整块交给 remark 重写,同一段里其余的转义被去掉(git diff 多出无关改动)
describe('原地打字:同一段里的反斜杠转义保持原写法', () => {
  it.each([
    ['段落', 'Intro.\n\nCall foo\\_bar() and see \\[1\\] and 5 \\* 3 end\n\nEnd.\n', 'Call', 'Intro.\n\nCallQ foo\\_bar() and see \\[1\\] and 5 \\* 3 end\n\nEnd.\n'],
    ['转义之后打字', 'Price \\* 2 here\n', '2', 'Price \\* 2Q here\n'],
    ['标题', '# Head \\* esc\n', 'Head', '# HeadQ \\* esc\n'],
    ['列表项', '- item \\* esc\n', 'item', '- itemQ \\* esc\n'],
    ['转义的反斜杠', 'a \\\\ b \\# c end\n', 'end', 'a \\\\ b \\# c endQ\n'],
  ])('%s', async (_l, doc, after, want) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, after, true));
    typeText(o.view, 'Q');
    expect(save(o).out).toBe(want);
  });
});

describe('块里加标记整块重写时,未改动文字里的字符引用保持原写法(第 280 轮 B 组)', () => {
  it.each([
    ['不可见 / 特殊字符', 'A&nbsp;B &#8203;C &copy; D&#x2003;E end\n', 'A&nbsp;B &#8203;C &copy; D&#x2003;E **end**\n'],
    ['&amp; 与 &lt;tag&gt;', 'a &amp; b &lt;tag&gt; c end\n', 'a &amp; b &lt;tag&gt; c **end**\n'],
    ['列表项里', '- x &amp; y&nbsp;z end\n', '- x &amp; y&nbsp;z **end**\n'],
    ['多行段落', 'a &amp; b\nc &lt;d&gt; end\n', 'a &amp; b\nc &lt;d&gt; **end**\n'],
    ['行内代码里的不动', '`&amp;` x &amp; [&copy;](u) end\n', '`&amp;` x &amp; [&copy;](u) **end**\n'],
    ['标题', '## a&nbsp;b &#42; end\n', '## a&nbsp;b &#42; **end**\n'],
  ])('%s:选中 end 加粗', async (_l, doc, want) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'end'), posOf(o.view, 'end', true));
    key(o.view, 'b', { mod: true });
    expect(save(o).out).toBe(want);
  });

  it('只打字(原地改)照旧逐字保留', async () => {
    const o = await open('A&nbsp;B &amp; &lt;t&gt; end\n');
    setSel(o.view, posOf(o.view, 'end', true));
    typeText(o.view, 'X');
    expect(save(o).out).toBe('A&nbsp;B &amp; &lt;t&gt; endX\n');
  });
});

describe('未改动的 NUL 按原文写回,不变成 U+FFFD(第 290 轮 B 组)', () => {
  // 解析器把 U+0000 读成 U+FFFD(CommonMark 2.3):编辑器里看到的是 U+FFFD,原文是 NUL
  const head = `# T\n\n${'p'.repeat(600)}\n\n`;
  it.each([
    ['段内、NUL 之前打字', 'abc\0q', 'ab', 'abZc\0q'],
    ['段首打字', 'abc\0q', '', 'Zabc\0q'],
    ['段尾打字', 'abc\0q', 'abc�q', 'abc\0qZ'],
    ['NUL 之后打字', 'abc\0qr', 'abc�q', 'abc\0qZr'],
    ['长段落中间', `${'x'.repeat(80)} mid ${'y'.repeat(80)}\0 tail`, `${'x'.repeat(80)} m`, `${'x'.repeat(80)} mZid ${'y'.repeat(80)}\0 tail`],
    ['多个 NUL', 'a\0bc\0d\0', 'a�b', 'a\0bZc\0d\0'],
    ['原文真有 U+FFFD 不误改', 'ab�c\0d', 'a', 'aZb�c\0d'],
    ['行内代码里', 'x `c\0d` y', 'x', 'xZ `c\0d` y'],
    // 第 291 轮 A1:原地改的结果已是原文字节,不再按字符差异换回 —— 此前紧挨 NUL 的真 U+FFFD 被换成 NUL
    ['NUL 紧挨真 U+FFFD', 'x\0�y tail', 'x��', 'x\0�Zy tail'],
    ['NUL、真 U+FFFD、NUL 相邻', 'x\0�\0y tail', 'x���', 'x\0�\0Zy tail'],
  ])('%s', async (_l, para, before, want) => {
    const o = await open(`${head}${para}\n\nsecond para\n`);
    const start = posOf(o.view, para.replace(/\0/g, '�').slice(0, 2));
    setSel(o.view, start + before.length);
    typeText(o.view, 'Z');
    expect(save(o).out).toBe(`${head}${want}\n\nsecond para\n`);
  });

  it.each([
    ['段落', 'a\0b end\n', 'a\0b **end**\n'],
    ['原文真有 U+FFFD 不误改', 'a�b\0c end\n', 'a�b\0c **end**\n'],
    ['行内代码里', '`x\0y` z end\n', '`x\0y` z **end**\n'],
  ])('整块重写(加粗):%s', async (_l, doc, want) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'end'), posOf(o.view, 'end', true));
    key(o.view, 'b', { mod: true });
    expect(save(o).out).toBe(want);
  });

  // 第 292 轮 A1:NUL、解析成 U+FFFD 的字符引用、真 U+FFFD 解析后都是 U+FFFD,原文写法各不相同 —— 未改动处逐字节照原文
  const tokens = [
    'A &#xFFFD;\0 bend',
    'A &#0;\0 bend',
    'A &#xD800;\0 bend',
    'A &#65533;\0\0 bend',
    'A \0&#xFFFD;\0 bend',
    'A &#xFFFD;\0&#xFFFD; bend',
    'A &#xFFFD;&#xFFFD;\0 bend',
    'A &#xFFFD;�\0 bend',
  ];
  it.each(tokens)('原地改(打字):%j', async (para) => {
    const o = await open(`${para}\n`);
    setSel(o.view, posOf(o.view, 'bend', true));
    typeText(o.view, 'Z');
    expect(save(o).out).toBe(`${para}Z\n`);
  });

  it.each(tokens)('整块重写(加粗):%j', async (para) => {
    const o = await open(`${para}\n`);
    setSel(o.view, posOf(o.view, 'bend'), posOf(o.view, 'bend', true));
    key(o.view, 'b', { mod: true });
    expect(save(o).out).toBe(`${para.replace('bend', '**bend**')}\n`);
  });

  // 第 292 轮 A1(普通编辑模糊测试 seed=292 round=338):前后是两个相同的标题(按写法找原文块),后一个曾对上
  // 前一个原文标题,中间被改的段落整段走 remark,NUL 被写成 U+FFFD
  it('两个相同标题之间的段落里删字:按原文块原地改', async () => {
    const o = await open('# A\n\np\0 four &amp; x.\n\n# A\n');
    setSel(o.view, posOf(o.view, 'four'), posOf(o.view, 'four', true));
    key(o.view, 'Backspace');
    expect(save(o).out).toBe('# A\n\np\0  &amp; x.\n\n# A\n');
  });
});

describe('写法相同的块按原文块对位(第 293 轮 A1 复审)', () => {
  // 第 293 轮 A1 复审:同名但写法不同的两个标题,别的块移到前面后,第一个标题曾对上后一个原文标题(两个标题都对上它)、写成另一种写法。
  // 已用过的原文块不再选,同写法的第 k 个块优先对原文第 k 个
  it.each([
    ['# A', 'A\n==='],
    ['# A', '# A #'],
    ['A\n===', '# A'],
  ])('同名不同写法的标题 %j / %j:别的块 ⌥↑ 移到文首,两个标题各按原写法', async (h1, h2) => {
    const o = await open(`${h1}\n\np one\n\np two\n\np three\n\n${h2}\n\np five\n`);
    setSel(o.view, posOf(o.view, 'two'));
    key(o.view, 'ArrowUp', { alt: true });
    key(o.view, 'ArrowUp', { alt: true });
    expect(save(o).out).toBe(`p two\n\n${h1}\n\np one\n\np three\n\n${h2}\n\np five\n`);
  });

  // 没有编辑器节点身份时(如写不出时按最近写出的内容重建的原文块是解析出的节点)只能按写法找候选:已用过的不再选、同一组候选
  // 里第 k 个块对第 k 个原文块,其次才是上一个之后的第一个
  it('matchLevel:写法相同的候选按出现次序对位、不重复使用;中间改了一块,后一个不对上前一个', async () => {
    const o = await open('x\n');
    const s = o.view.state.schema;
    const h = (): PmNode => s.nodes.heading!.create({ level: 1, id: '' }, s.text('A'));
    const p = (t: string): PmNode => s.nodes.paragraph!.create(null, s.text(t));
    const levelOf = (nodes: PmNode[]): never => ({ blocks: nodes.map((node) => ({ node })), gaps: [] }) as never;
    const src = [h(), p('p one'), p('p two'), p('p three'), h(), p('p five')];
    expect(matchLevel(levelOf(src), [src[2]!, h(), src[1]!, src[3]!, h(), src[5]!])).toEqual([2, 0, 1, 3, 4, 5]);
    const src2 = [h(), p('p four'), h()];
    expect(matchLevel(levelOf(src2), [h(), p('p '), h()])).toEqual([0, -1, 2]);
  });

  // 第 294 轮 A1 复审:大量写法相同、没有身份的块(粘贴的块、写不出后重建的原文块)按组键拼接 / 全表扫描是 O(n²),
  // 写出一次阻塞界面数百毫秒到数秒。近线性:3000 块远低于上限(阈值宽松避免抖动)
  it('matchLevel:3000 个写法相同、没有身份的块近线性对位', async () => {
    const o = await open('x\n');
    const s = o.view.state.schema;
    const h = (): PmNode => s.nodes.heading!.create({ level: 1, id: '' }, s.text('A'));
    const levelOf = (nodes: PmNode[]): never => ({ blocks: nodes.map((node) => ({ node })), gaps: [] }) as never;
    const n = 3000;
    const level = levelOf(Array.from({ length: n }, h));
    const nodes = Array.from({ length: n }, h);
    const t0 = performance.now();
    const out = matchLevel(level, nodes);
    const ms = performance.now() - t0;
    expect(out).toEqual(Array.from({ length: n }, (_, i) => i));
    expect(ms).toBeLessThan(100);
    // 倒序给出(每个都不接着上一个):仍按出现次序各对一个、不重复
    const rev = matchLevel(levelOf(Array.from({ length: n }, h)), Array.from({ length: n }, h).reverse());
    expect(new Set(rev).size).toBe(n);
  });

  // structure-edit-fuzz FUZZ_SEED=293 round 226:setext 标题 ⌥↓ 移到段落后、紧跟的同名 `# … #` 标题改了字 —— 移动的标题按身份
  // (编辑器补写 id 后的新节点继承原文块)对位,不按写法认成后一个原文标题
  it('setext 标题 ⌥↓ 移过段落、后面的同名 ATX 标题改字:移动的标题仍按 setext 原样', async () => {
    const o = await open('Heading one\n===\n\npara x\n\n# Heading one #\n');
    setSel(o.view, posOf(o.view, 'one', true));
    key(o.view, 'ArrowDown', { alt: true });
    setSel(o.view, o.view.state.doc.content.size - 1);
    key(o.view, 'Backspace');
    expect(save(o).out).toMatch(/^para x\n\nHeading one\n===\n\n[^\n]*Heading on[^e]/);
  });
});
