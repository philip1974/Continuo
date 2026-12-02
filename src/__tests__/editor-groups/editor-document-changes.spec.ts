// 单元(TDD):documentChanges —— 外部重载 / 还原把文档换成另一版本时的细粒度差异(src/panels/Editor/minimal-change.ts)。
// 钉住:套用后恰为新内容、区段有序不重叠;落点有歧义时取最靠后的(与「最长公共前缀」单段替换的选法一致);整行增删写成「上一行行尾的
// 换行 + 该行」;不拆代理对;大文件按行求差异、限定工作量(第 92 轮审计:1 万行每 10 行改一处 19s、10 万行 > 12 分钟);同一对内容只算一次。
import { describe, expect, it } from 'vitest';
import { ChangeSet, Text } from '@codemirror/state';
import { documentChanges } from '../../panels/Editor/minimal-change';

function apply(prev: string, next: string): string {
  const changes = documentChanges(prev, next);
  for (let i = 1; i < changes.length; i++) expect(changes[i]!.from).toBeGreaterThanOrEqual(changes[i - 1]!.to);
  return ChangeSet.of(changes, prev.length).apply(Text.of(prev.split('\n'))).toString();
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('documentChanges:正确性', () => {
  it('相同 → 空;套用后恰为新内容(随机编辑 fuzz,含换行 / 重复内容 / 代理对)', () => {
    expect(documentChanges('abc', 'abc')).toEqual([]);
    const alphabet = ['a', 'b', '\n', '[', ']', '😀', 'x'];
    for (let seed = 1; seed <= 400; seed++) {
      const rnd = mulberry32(seed);
      const word = (): string => Array.from({ length: Math.floor(rnd() * 6) }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join('');
      let prev = Array.from({ length: Math.floor(rnd() * 12) }, word).join('');
      let next = prev;
      for (let k = Math.floor(rnd() * 5); k >= 0; k--) {
        const at = Math.floor(rnd() * (next.length + 1));
        const del = Math.floor(rnd() * 4);
        next = next.slice(0, at) + word() + next.slice(Math.min(next.length, at + del));
      }
      // 代理对被上面的切片拆开时两边都是同样的孤立代理,仍须原样得到 next
      expect(apply(prev, next), `seed ${seed}`).toBe(next);
      [prev, next] = [next, prev];
      expect(apply(prev, next), `seed ${seed} 反向`).toBe(next);
    }
  });

  it('不把代理对拆在两半', () => {
    const changes = documentChanges('x😀y', 'x😁y');
    expect(changes).toEqual([{ from: 1, to: 3, insert: '😁' }]);
  });
});

describe('documentChanges:落点有歧义时取最靠后的(同最长公共前缀)', () => {
  it.each([
    ['重复', 'ab\n', 'abab\n', [{ from: 2, to: 2, insert: 'ab' }]],
    ['行尾追加', 'foo bar\n', 'foo bar bar\n', [{ from: 7, to: 7, insert: ' bar' }]],
    ['追加 [2]', 'x = [1]\n', 'x = [1][2]\n', [{ from: 7, to: 7, insert: '[2]' }]],
    ['复制一行(写成上一行行尾换行 + 该行)', '- item\n', '- item\n- item\n', [{ from: 6, to: 6, insert: '\n- item' }]],
    ['删掉重复的后一个', 'abab\n', 'ab\n', [{ from: 2, to: 4, insert: '' }]],
    ['删掉重复行的后一行', '- item\n- item\n', '- item\n', [{ from: 6, to: 13, insert: '' }]],
  ])('%s', (_name, prev, next, want) => {
    expect(documentChanges(prev, next)).toEqual(want);
  });

  it('只替换真正改了的区段:同一行里隔着未改内容的两处修改各成一段,不同行的各成一段', () => {
    expect(documentChanges('[a][b][c]\n', '[x][b][y]\n')).toEqual([
      { from: 1, to: 2, insert: 'x' },
      { from: 7, to: 8, insert: 'y' },
    ]);
    expect(documentChanges('l1\nl2\nl3\nl4\n', 'l1\nL2\nl3\nL4\n')).toEqual([
      { from: 3, to: 4, insert: 'L' },
      { from: 9, to: 10, insert: 'L' },
    ]);
  });
});

describe('documentChanges:同一对内容只算一次(各视图 / 缓存状态共享结果)', () => {
  it('内容相同的另一对字符串 → 同一份结果', () => {
    const prev = 'a\nb\nc\n'.repeat(10);
    const next = prev.replace('b', 'B');
    const first = documentChanges(prev, next);
    expect(documentChanges(prev.slice(0), `${next}`)).toBe(first);
  });
});

describe('documentChanges:大文件不卡(按行求差异、限定工作量)', () => {
  const lines = (n: number): string[] => Array.from({ length: n }, (_, i) => `  const value${i} = compute(${i}, "item ${i % 97}");`);
  // 量本进程的 CPU 时间(user + system),不用墙钟:机器高负载时墙钟被别的进程拉长(此前 1s 限时在并发跑测时超时),
  // CPU 时间只随本算法的工作量变。上限相对回归值留足余量:修复前 1 万行 19s、10 万行 > 12 分钟,正常 < 0.5s。
  const time = (prev: string, next: string): number => {
    const t0 = process.cpuUsage();
    const changes = documentChanges(prev, next);
    const used = process.cpuUsage(t0);
    const ms = (used.user + used.system) / 1000;
    expect(ChangeSet.of(changes, prev.length).apply(Text.of(prev.split('\n'))).toString()).toBe(next);
    return ms;
  };

  it('1 万行每 10 行改一处 / 10 万行的多种改法都在限时内,且改了哪几行就只有那几处', () => {
    const base = lines(10_000);
    const prev = `${base.join('\n')}\n`;
    const next = `${base.map((l, i) => (i % 10 === 0 ? l.replace('compute', 'calc') : l)).join('\n')}\n`;
    expect(time(prev, next)).toBeLessThan(3000);
    expect(documentChanges(prev, next)).toHaveLength(1000);

    const big = lines(100_000);
    const bigPrev = `${big.join('\n')}\n`;
    const variants: [string, string[]][] = [
      ['每 10 行改一处', big.map((l, i) => (i % 10 === 0 ? l.replace('compute', 'calc') : l))],
      ['每 10 行插一行 / 删一行', big.flatMap((l, i) => (i % 20 === 0 ? [l, '// added'] : i % 20 === 10 ? [] : [l]))],
      ['整篇缩进', big.map((l) => `  ${l}`)],
      ['整篇倒序', [...big].reverse()],
      ['整篇换掉', big.map((_, i) => `other ${i}`)],
      ['中间改一处', big.map((l, i) => (i === 50_000 ? `${l} // x` : l))],
    ];
    for (const [name, v] of variants) expect(time(bigPrev, `${v.join('\n')}\n`), name).toBeLessThan(4000);
  }, 60_000); // 构造 / 校验 10 万行文档本身要数秒墙钟:全量并发下 5s 默认超时曾偶发超出(CPU 限时照旧)
});
