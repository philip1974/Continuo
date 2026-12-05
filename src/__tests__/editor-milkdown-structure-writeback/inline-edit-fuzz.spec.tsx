// @vitest-environment jsdom
// 普通编辑模糊测试(第九十二轮审计 A 组 1 的守护):随机文档 × 随机普通编辑(打字含空格、删掉一段文字、给一段文字加粗 / 斜体 /
// 删除线 / 链接,含首尾空白),保存后断言照常写出 —— 不报告写不出(不以 lossy 代替正常保存)、读回与编辑器等价、重新打开再保存不变。
// 第九十一轮的安全网逐个比较文字节点,标记首尾的空白(写出时移到标记外)让这类编辑整段存不下来。见同目录 README.md。
// FUZZ_SEED / FUZZ_N / FUZZ_FROM:本地加大轮数。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { equivalentBlock } from '../../panels/Editor/milkdown-source-blocks';
import { closeAll, key, open, typeText } from './harness';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

afterEach(closeAll);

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

// 普通文字块(不含自动链接、硬换行、行内代码:那些另有专门的规范)
const BLOCKS = [
  '# Heading one here',
  '## Second *em* head',
  'Plain paragraph with **bold** and [link](https://x.y) words.',
  'Some **foo bar** text and *it al* and ~~st rk~~ end.',
  'Soft\nwrapped line',
  '- a b\n- c d\n- e f',
  '1. one x\n2. two y',
  '- [ ] todo it\n- [x] done it',
  '> quote line\n> more words',
  '| h1 | h2 |\n|---|---|\n| a b | c d |',
  '- item **bold it** x\n- two',
  // 全角空格 / 不换行空格 / 制表符(第九十三轮审计 A 组 1:CommonMark 的 Unicode 空白,上游只把半角空格移出标记)
  'Wide　gap and nbsp\tand **ab　cd** or *ef gh* x.',
  // 链接里部分文字加粗 / 斜体 / 删除线、链接紧贴前文(第九十四轮审计 A 组:上游先开加粗再开链接,链接被拆、`see**[` 写不出)
  'Alpha [**bold** tail](https://e.f) zed and see[*it* more ~~st~~](https://g.h) end.',
  'see[**bold** tail](https://e.f) zed *x [**b** c](https://e.f) d* y',
  // 字符引用(第 280 轮 B 组:加标记整块重写时未改动的照原写法)
  'Ref&nbsp;one &amp; two &lt;tag&gt; &#42; three&#x2003;four &copy; five.',
  // NUL(第 290 轮 B 组:解析成 U+FFFD,未改动的按原文写回)
  'Nul\0one two\0 three `c\0d` four.',
  // NUL 紧挨真 U+FFFD(第 291 轮 A1:此前在其后打字,真 U+FFFD 被写成 NUL)
  'Adj\0�one two �\0� three `c\0�d` four.',
  // 解析成 U+FFFD 的字符引用紧挨 NUL / 真 U+FFFD(第 292 轮 A1:此前原地改时 NUL 被写成紧挨着的字符引用)
  'Ref &#xFFFD;\0one &#0;\0� two \0&#65533;\0 three &#xD800;�&#xFFFD; four.',
];
/** 解析成 U+FFFD 的字符引用写法(写出的个数不多于原文:NUL / 真 U+FFFD 没被写成它们)。 */
const FFFD_REFS = ['&#xFFFD;', '&#0;', '&#65533;', '&#xD800;'];
const WORDS =['a', ' ', 'word', ' x ', 'Hi', '中文', ' end', '　', ' ', '\t'];
const MARKS = ['strong', 'emphasis', 'strike_through', 'link'];

/** 不带标记(`marked`:带非代码标记)的文字节点 `[起点, 文字]`。 */
function plainTexts(v: EditorView, marked = false): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  v.state.doc.descendants((n, p) => {
    if (!n.isText) return;
    if (marked ? n.marks.length > 0 && !n.marks.some((m) => m.type.spec.code) : n.marks.length === 0) out.push([p, n.text!]);
  });
  return out;
}

/** 随机一个不带标记的文字节点里的一段(`empty`:收起的光标)。 */
function pick(v: EditorView, r: () => number, empty: boolean): boolean {
  const texts = plainTexts(v);
  if (texts.length === 0) return false;
  const [s, text] = texts[Math.floor(r() * texts.length)]!;
  const a = s + Math.floor(r() * text.length);
  const b = empty ? a : Math.min(s + text.length, a + 1 + Math.floor(r() * (s + text.length - a)));
  v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, a, b)));
  return true;
}

/**
 * 随机几个整词(可连带其后的空白;加粗 / 斜体等标记的首尾空白是要守护的情形)。只在词边界上加标记:标点紧挨字母处的强调
 *(`end*.*`)CommonMark 本就写不出,不是普通编辑。
 */
function pickWords(v: EditorView, r: () => number, marked = false): boolean {
  const texts = plainTexts(v, marked).filter(([, t]) => /\S/.test(t));
  if (texts.length === 0) return false;
  const [s, text] = texts[Math.floor(r() * texts.length)]!;
  const tokens = [...text.matchAll(/\S+|\s+/g)].map((m) => [m.index, m.index + m[0].length, /\S/.test(m[0])] as const);
  const words = tokens.filter(([, , w]) => w);
  const [start] = words[Math.floor(r() * words.length)]!;
  const tail = tokens.filter(([a]) => a >= start);
  const [, end] = tail[Math.floor(r() * Math.min(tail.length, 4))]!;
  v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, s + start, s + end)));
  return true;
}

type Op = (v: EditorView, r: () => number) => void;
const OPS: ReadonlyArray<readonly [string, Op]> = [
  ['type', (v, r) => pick(v, r, r() < 0.7) && typeText(v, WORDS[Math.floor(r() * WORDS.length)]!)],
  ['delete', (v, r) => pick(v, r, false) && key(v, 'Backspace')],
  // 删掉加粗 / 链接等里的整词(`**ab　cd**` 删 `cd` 后标记末尾是空白)
  ['delete-in-mark', (v, r) => pickWords(v, r, true) && key(v, 'Backspace')],
  [
    'mark',
    (v, r) => {
      if (!pickWords(v, r)) return;
      const { from, to } = v.state.selection;
      const name = MARKS[Math.floor(r() * MARKS.length)]!;
      const type = v.state.schema.marks[name]!;
      v.dispatch(v.state.tr.addMark(from, to, type.create(name === 'link' ? { href: 'https://e.x' } : {})));
    },
  ],
];

describe('普通编辑模糊测试', () => {
  it('随机文档 × 随机普通编辑:照常保存(不报告写不出)、读回等价、再保存不变', async () => {
    const rounds = Number(process.env.FUZZ_N ?? 60);
    const seed = Number(process.env.FUZZ_SEED ?? 92);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      const n = 1 + Math.floor(r() * 3);
      const doc = Array.from({ length: n }, () => BLOCKS[Math.floor(r() * BLOCKS.length)]!).join('\n\n') + '\n';
      const o = await open(doc);
      const steps: string[] = [];
      for (let k = 1 + Math.floor(r() * 3); k > 0; k -= 1) {
        const [name, run] = OPS[Math.floor(r() * OPS.length)]!;
        steps.push(name);
        run(o.view, r);
      }
      const out = o.crepe.getMarkdown();
      const label = `seed=${seed} round=${round} steps=${steps.join(', ')}\nIN : ${JSON.stringify(doc)}\nOUT: ${JSON.stringify(out)}\nDOC: ${JSON.stringify(o.view.state.doc.toJSON())}\nBACK: ${JSON.stringify(o.parse(out).toJSON())}`;
      expect(o.blocks.lossy(), `普通编辑被报告写不出\n${label}`).toBe(false);
      expect(equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同\n${label}`).toBe(true);
      // 打的字里没有 NUL / U+FFFD,编辑只会删掉它们:写出的比原文多 → NUL 与真 U+FFFD 互相写错了(第 290 轮 B 组 / 第 291 轮 A1)
      const count = (s: string, c: string): number => s.split(c).length - 1;
      expect(count(out, '�'), `NUL 写成了 U+FFFD\n${label}`).toBeLessThanOrEqual(count(doc, '�'));
      expect(count(out, '\0'), `真 U+FFFD 写成了 NUL\n${label}`).toBeLessThanOrEqual(count(doc, '\0'));
      for (const ref of FFFD_REFS) expect(count(out, ref), `写出了多的 ${ref}\n${label}`).toBeLessThanOrEqual(count(doc, ref));
      const again = await open(out);
      expect(again.crepe.getMarkdown(), `重新打开再保存变了\n${label}`).toBe(out);
      await closeAll();
    }
  }, 600_000);
});
