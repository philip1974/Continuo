// BDD: editor-save-conflict-compare / 差异先按行、再在块里按字符(同 VSCode 差异编辑器)。整篇按字符比较时(@codemirror/merge 默认),
// 较短一侧超过 scanLimit 换算的长度就退回粗略匹配:几十 KB 的文件只改分散几行也并成横跨几百行的一个大块;末行无换行、另一侧在其后
// 追加行时没改的末行也被吞进块里。
import { describe, expect, it } from 'vitest';
import { Chunk, type Change } from '@codemirror/merge';
import { ChangeSet, Text } from '@codemirror/state';
import { lineFirstDiff } from '../../panels/Editor/conflict-line-diff';

const INNER = { scanLimit: 500, timeout: 1000 };
const CONFIG = { ...INNER, override: (a: string, b: string) => lineFirstDiff(a, b, INNER) };

/** 各差异块在两侧的行范围(1 起,[首行, 末行];空侧给 [行, 行 - 1] 形式的插入点)。 */
function chunkLines(a: string, b: string): string[] {
  const ta = Text.of(a.split('\n'));
  const tb = Text.of(b.split('\n'));
  return Chunk.build(ta, tb, CONFIG).map((c) => {
    const la = c.fromA === c.toA ? `A@${ta.lineAt(c.fromA).number}` : `A${ta.lineAt(c.fromA).number}-${ta.lineAt(c.endA).number}`;
    const lb = c.fromB === c.toB ? `B@${tb.lineAt(c.fromB).number}` : `B${tb.lineAt(c.fromB).number}-${tb.lineAt(c.endB).number}`;
    return `${la} ${lb}`;
  });
}

function apply(a: string, b: string, changes: readonly Change[]): string {
  let out = '';
  let pos = 0;
  for (const c of changes) {
    expect(c.fromA).toBeGreaterThanOrEqual(pos);
    out += a.slice(pos, c.fromA) + b.slice(c.fromB, c.toB);
    pos = c.toA;
  }
  return out + a.slice(pos);
}

describe('保存冲突差异:按行再按字符', () => {
  it('几十 KB、只改分散的几行 → 每处一个块(此前并成一个覆盖几百行的块)', () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `  const value${i} = compute(${i}, 'some longer text to make the file big');`);
    const a = lines.join('\n') + '\n';
    const edited = [50, 275, 500, 725];
    const b = lines.map((l, i) => (edited.includes(i) ? l + ' // edited' : l)).join('\n') + '\n';
    expect(a.length).toBeGreaterThan(40_000);
    expect(chunkLines(a, b)).toEqual(edited.map((i) => `A${i + 1}-${i + 1} B${i + 1}-${i + 1}`));
  });

  it('改一行、隔一行未改再追加行 → 两处,中间没改的行不算改动', () => {
    const a = 'const a = 1;\nconst b = 2;\nreturn a + b;\n';
    const b = 'const a = 1;\nconst b = 3;\nreturn a + b;\nfoo();\nbar();\n';
    expect(chunkLines(a, b)).toEqual(['A2-2 B2-2', 'A@4 B4-5']);
  });

  it('块内仍按字符标出改动(行内高亮)', () => {
    const changes = lineFirstDiff('x\nhello world\ny\n', 'x\nhello there\ny\n', INNER);
    expect(changes.length).toBeGreaterThan(0);
    for (const c of changes) {
      expect(c.fromA).toBeGreaterThanOrEqual(8);
      expect(c.toA).toBeLessThanOrEqual(13);
    }
  });

  // 改动行很多:Myers 按行要跑几百毫秒到几秒(编辑时 @codemirror/merge 对受影响的块再算一次,此前每次按键都卡 1 秒);
  // 曾按计时预算整篇退回按字符,又把分散的改动并成横跨全文的一块(且结果随机器快慢变)。现按两侧各只出现一次的行定锚点(同 git
  // diff --patience),只在锚点之间做 Myers:确定、快,块仍逐行分开
  it.each([2, 10])('两万行每 %i 行改一行 → 首次计算与编辑后的增量更新都不卡,改动逐行分开', { retry: 2 }, (every) => {
    const la = Array.from({ length: 20000 }, (_, i) => `line ${i} some padding text here`);
    const lb = la.map((l, i) => (i % every ? l : `LINE ${i} x`));
    const ta = Text.of(la);
    const tb = Text.of(lb);
    let t = performance.now();
    const chunks = Chunk.build(ta, tb, CONFIG);
    expect(performance.now() - t).toBeLessThan(1000); // 打开时一次(上万块的字符级细化);此前退回整篇按字符时要 5 秒
    expect(chunks).toHaveLength(20000 / every);
    const edit = tb.length >> 1;
    const changes = ChangeSet.of({ from: edit, insert: 'z' }, tb.length);
    t = performance.now();
    Chunk.updateB(chunks, ta, changes.apply(tb), changes, CONFIG);
    expect(performance.now() - t).toBeLessThan(50);
  });

  // 唯一行只有一两条且挪了位置时,锚点把中间大段重复行判成整段删除 + 整段插入:中小文件先整篇按行 Myers,来不及才用锚点
  it.each([
    ['首行挪到末尾、中间是 200 行相同语句', ['-- header', ...Array(200).fill('INSERT INTO t VALUES (1);')], (l: string[]) => [...l.slice(1), l[0]!]],
    ['首尾 [ ] 互换、中间是重复项', ['[', ...Array(120).fill('  { "x": 1 },'), ']'], (l: string[]) => [']', ...l.slice(1, -1), '[']],
    // 超过两万行(不先试整篇 Myers 的那档):此前锚点只剩一个,整篇判成一个块
    ['两万多行:首尾两行互换、中间是重复项', ['HEAD_A', ...Array.from({ length: 22000 }, (_, i) => ['  },', '  {', '    "a": 1,', ''][i % 4]!), 'TAIL_B'], (l: string[]) => [l[l.length - 1]!, ...l.slice(1, -1), l[0]!]],
  ])('%s → 只报挪动的那几行', (_l, la, edit) => {
    const a = la.join('\n') + '\n';
    const b = edit(la).join('\n') + '\n';
    const changes = lineFirstDiff(a, b, INNER);
    expect(apply(a, b, changes)).toBe(b);
    expect(changes.reduce((n, c) => n + (c.toA - c.fromA) + (c.toB - c.fromB), 0)).toBeLessThan(60);
  });

  // 整篇 Myers 的时限不是硬上限:超时后 @codemirror/merge 转粗略匹配,重复行很多的大文件上它自己要 1 秒多 —— 只在行数不大时先试
  it('五万行只有空行与 `}` 交替(每千行插一行)→ 首次计算不卡', { retry: 2 }, () => {
    const la = Array.from({ length: 50000 }, (_, i) => (i % 2 ? '}' : ''));
    const lb = la.flatMap((l, i) => (i % 1000 === 0 ? ['X', l] : [l]));
    const a = la.join('\n');
    const b = lb.join('\n');
    const t = performance.now();
    const changes = lineFirstDiff(a, b, INNER);
    expect(performance.now() - t).toBeLessThan(400);
    expect(apply(a, b, changes)).toBe(b);
  });

  it('锚点之间重复行多(空行、`}`):照样按行对齐', () => {
    const a = ['function a() {', '  x();', '}', '', 'function b() {', '  y();', '}', ''].join('\n');
    const b = ['function a() {', '  x2();', '}', '', '', 'function b() {', '  y();', '}', ''].join('\n');
    expect(apply(a, b, lineFirstDiff(a, b, INNER))).toBe(b);
    const changed = lineFirstDiff(a, b, INNER).map((c) => b.slice(c.fromB, c.toB));
    expect(changed.join('|')).toBe('2|\n');
  });

  it('改动套用到 A 恰得 B(随机文档,含首尾增删、空文档、末尾有 / 无换行)', () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const words = ['', 'a', 'b', 'foo', 'bar baz', '  x', 'é'];
    const doc = () => Array.from({ length: rnd(8) }, () => words[rnd(words.length)]).join('\n') + (rnd(2) ? '\n' : '');
    for (let i = 0; i < 2000; i++) {
      const a = doc();
      const b = rnd(3) ? doc() : a.split('\n').filter(() => rnd(4) > 0).join('\n');
      expect(apply(a, b, lineFirstDiff(a, b, INNER)), JSON.stringify([a, b])).toBe(b);
    }
  });
});
