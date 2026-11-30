// @vitest-environment jsdom
// 链接里只有部分文字带加粗 / 斜体(第九十四轮审计 A 组):同段别处改动后保存,链接不被拆成两个、紧贴前文时照常写出。
// 嵌套顺序由上游 @milkdown/transformer 7.23.1 决定(Milkdown/milkdown#2537;此前是 Continuo 的构建期补丁)。见同目录 README.md。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MARK_ORDERS, equivalentBlock, type MarkOrder } from '../../panels/Editor/milkdown-source-blocks';
import { closeAll, open, posOf, type Opened } from './harness';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

afterEach(closeAll);

function save(o: Opened): string {
  const out = o.crepe.getMarkdown();
  expect(o.blocks.lossy(), out).toBe(false);
  expect(equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同:\n${out}`).toBe(true);
  return out;
}

/** 给第一处 `word` 加斜体(同选中后 ⌘I)。 */
function italic(o: Opened, word: string): void {
  const a = posOf(o.view, word);
  o.view.dispatch(o.view.state.tr.addMark(a, a + word.length, o.view.state.schema.marks.emphasis!.create()));
}

const U = 'https://e.f';

describe('链接里部分文字带标记:同段别处加标记后保存,链接原样', () => {
  it('审计 A:`Alpha [**bold** tail](url) zed` 给 Alpha 加斜体 → 链接不拆成两个', async () => {
    const o = await open(`Alpha [**bold** tail](${U}) zed\n`);
    italic(o, 'Alpha');
    expect(save(o)).toBe(`*Alpha* [**bold** tail](${U}) zed\n`);
  });

  it('审计 B:链接紧贴前文 `see[**bold** tail](url) zed` 给 zed 加斜体 → 照常写出(不报告写不出)', async () => {
    const o = await open(`see[**bold** tail](${U}) zed\n`);
    italic(o, 'zed');
    expect(save(o)).toBe(`see[**bold** tail](${U}) *zed*\n`);
  });

  it.each([
    `[*it* tail](${U})`,
    `[~~st~~ tail](${U})`,
    `[\`co\` tail](${U})`,
    `[a **b** c](${U})`,
    `[**bo** *it*](${U})`,
    `[***bi*** *i* **b** ~~s~~ \`c\` t](${U})`,
    `[**bold** tail](${U} "T")`,
    // 相邻的另一个链接(地址不同 / 地址相同但隔着不带链接的空格)不并进来
    `[**a** x](${U})[b](https://g.h)`,
    `[**a** x](${U}) [b](${U})`,
  ])('`%s`:同段别处加斜体后原样写出(前有空格 / 紧贴前文)', async (link) => {
    for (const md of [`Alpha ${link} zed\n`, `see${link} zed\n`]) {
      const o = await open(md);
      italic(o, md.startsWith('see') ? 'zed' : 'Alpha');
      const out = save(o);
      expect(out).toContain(link);
      await closeAll();
    }
  });

  // 外层标记紧贴前文(`see*[`)在 CommonMark 里本就不是强调,只测前有空格
  it.each([`*[**bold** tail](${U})*`, `**[*it* tail](${U})**`])(
    '链接外层还有标记 `%s`:同段别处加斜体后原样写出',
    async (link) => {
      const o = await open(`Alpha ${link} zed\n`);
      italic(o, 'Alpha');
      expect(save(o)).toBe(`*Alpha* ${link} zed\n`);
    },
  );
});

/** 从第一处 `from` 的开头到第一处 `to` 的末尾加标记(同选中后 ⌘B / ⌘I / ⌘⌥X)。 */
function markRange(o: Opened, from: string, to: string, mark: string): void {
  const { state } = o.view;
  o.view.dispatch(state.tr.addMark(posOf(o.view, from), posOf(o.view, to, true), state.schema.marks[mark]!.create()));
}

// 第九十五轮审计 A 组:链接紧贴前面的字母 / 汉字,标记从链接延续到其后的文字 → 上游把标记写在链接外(`参见~~[`),
// 定界符前是字母、后是标点,按 CommonMark / GFM flanking 规则开不了 → 报告写不出、保存不了
describe('链接紧贴前文、给「链接 + 后文」加标记:照常保存,链接不拆', () => {
  it.each([
    ['strike_through', `参见[~~文档~~](${U})~~第三节~~。\n`],
    ['strong', `参见[**文档**](${U})**第三节**。\n`],
    ['emphasis', `参见[*文档*](${U})*第三节*。\n`],
  ])('中文 %s:标记写进链接里与链接后', async (mark, expected) => {
    const o = await open(`参见[文档](${U})第三节。\n`);
    markRange(o, '文档', '第三节', mark);
    expect(save(o)).toBe(expected);
  });

  it.each([
    ['strike_through', `see[~~four~~](${U}) ~~x~~\n`],
    ['strong', `see[**four**](${U}) **x**\n`],
    ['emphasis', `see[*four*](${U}) *x*\n`],
  ])('英文 %s:标记写进链接里与链接后', async (mark, expected) => {
    const o = await open(`see[four](${U}) x\n`);
    markRange(o, 'four', ' x', mark);
    expect(save(o)).toBe(expected);
  });

  it('前面是空格时照旧写在链接外(上游写法能写出就不换)', async () => {
    const o = await open(`参见 [文档](${U})第三节。\n`);
    markRange(o, '文档', '第三节', 'strike_through');
    expect(save(o)).toBe(`参见 ~~[文档](${U})第三节~~。\n`);
  });
});

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * 差分模糊测试:链接前后的文字(字母 / 汉字 / 空格 / 标点)× 随机一段选区 × 加粗 / 斜体 / 删除线。照常写法(依次试各种嵌套顺序)
 * 写不出的,必须只按上游默认顺序、只按优先级(7.23.0 及更早的上游写法)也都写不出;写得出的都与编辑器等价。
 * FUZZ_SEED / FUZZ_N 加大。
 */
describe('差分模糊测试:链接与前后文字上加标记', () => {
  const BEFORE = ['参见', 'see', 'see ', '见，', 'a.', '“', ''];
  const LINK = ['文档', 'four', 'a b', '**bo** t'];
  const AFTER = ['第三节。', ' x', '，后文', 'tail', '.', ''];
  const MARKS = ['strong', 'emphasis', 'strike_through'];
  const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

  async function write(doc: string, a: number, b: number, mark: string, orders: readonly MarkOrder[]) {
    const saved = MARK_ORDERS.splice(0, MARK_ORDERS.length, ...orders);
    try {
      const o = await open(doc);
      const { state } = o.view;
      o.view.dispatch(state.tr.addMark(a, b, state.schema.marks[mark]!.create()));
      const out = o.crepe.getMarkdown();
      const lossy = o.blocks.lossy();
      const equivalent = equivalentBlock(o.parse(out), o.view.state.doc);
      await closeAll();
      return { out, lossy, equivalent };
    } finally {
      MARK_ORDERS.splice(0, MARK_ORDERS.length, ...saved);
    }
  }

  it('写不出的 ⊆ 上游写法写不出的;写得出的都与编辑器等价', async () => {
    const rounds = Number(process.env.FUZZ_N ?? 60);
    const seed = Number(process.env.FUZZ_SEED ?? 95);
    for (let round = 0; round < rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      const doc = `${pick(r, BEFORE)}[${pick(r, LINK)}](${U})${pick(r, AFTER)}\n`;
      const mark = pick(r, MARKS);
      const probe = await open(doc);
      const size = probe.view.state.doc.firstChild!.content.size;
      await closeAll();
      if (size < 2) continue;
      const a = 1 + Math.floor(r() * (size - 1));
      const b = a + 1 + Math.floor(r() * (size + 1 - a));
      const label = `seed=${seed} round=${round} ${mark} [${a}, ${b}) ${JSON.stringify(doc)}`;
      const full = await write(doc, a, b, mark, ['upstream', 'link-outer', 'priority']);
      for (const orders of [['upstream'], ['priority']] as const) {
        const other = await write(doc, a, b, mark, orders);
        if (full.lossy) expect(other.lossy, `${label}\n${orders[0]} 写得出:${other.out}`).toBe(true);
        else if (!other.lossy) expect(other.equivalent, `${label}\n${orders[0]}:${other.out}`).toBe(true);
      }
      if (!full.lossy) expect(full.equivalent, `${label}\n${full.out}`).toBe(true);
    }
    // 有鉴别力:确有上游写不出、备选写法写得出的情形 —— 定向构造一例(随机轮次里有没有碰到依种子而定,不作断言依据)
    const doc = `参见[文档](${U})第三节。\n`;
    const [a, b] = [1 + '参见'.length, 1 + '参见文档第三节'.length];
    expect((await write(doc, a, b, 'strike_through', ['upstream'])).lossy).toBe(true);
    expect((await write(doc, a, b, 'strike_through', ['upstream', 'link-outer', 'priority'])).lossy).toBe(false);
  }, 600_000);
});
