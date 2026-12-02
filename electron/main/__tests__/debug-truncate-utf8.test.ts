// perf:debug variables / evaluate 的值截断此前逐码点调用 Buffer.byteLength(64KiB 截断 ≈ 64K 次 JS↔C++ 跨界,
// 单值 ~1.3ms,一次 variables 请求可阻塞 main 50–90ms)。改为逐码元累加字节;输出须与旧实现逐字相同。
import { describe, expect, it } from 'vitest';
import { truncateUtf8 } from '../../shared/utf8-byte-length';
import { truncateDebugOutput } from '../../shared/debug-output-truncate';

function reference(value: string, maxBytes: number): { value: string; truncated: boolean } {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return { value, truncated: false };
  let bytes = 0;
  let end = 0;
  for (const char of value) {
    const next = bytes + Buffer.byteLength(char, 'utf8');
    if (next > maxBytes) break;
    bytes = next;
    end += char.length;
  }
  return { value: value.slice(0, end), truncated: true };
}

describe('truncateUtf8', () => {
  const samples = [
    '',
    'abc',
    'a'.repeat(100),
    '中文字符'.repeat(30),
    'é'.repeat(50),
    '😀'.repeat(40),
    '\uD800x\uDC00y\uD83D',
    'ab😀cd\uD800􏿿e',
    'mix中😀é\uDC00'.repeat(20),
  ];
  it('任意上限下与逐码点 Buffer.byteLength 参考实现逐字相同', () => {
    for (const s of samples) {
      for (let max = 0; max <= 160; max++) {
        expect(truncateUtf8(s, max)).toEqual(reference(s, max));
      }
    }
  });

  it('不再逐字符调用 Buffer.byteLength(最多整串判长一次)', () => {
    const orig = Buffer.byteLength;
    let calls = 0;
    Buffer.byteLength = ((...args: Parameters<typeof Buffer.byteLength>) => {
      calls++;
      return orig(...args);
    }) as typeof Buffer.byteLength;
    try {
      truncateUtf8('x'.repeat(10_000), 100);
    } finally {
      Buffer.byteLength = orig;
    }
    expect(calls).toBeLessThanOrEqual(1);
  });
});

// 调试输出单条按行截断(第 161 轮 A1 #2)
describe('truncateDebugOutput', () => {
  const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');

  it('未超限原样返回;超限时结果 ≤ 上限、首尾行在、行结构保留(每行要么原样、要么原行开头 + …,末行可为 … + 原行结尾,省略处一行 …)', () => {
    let seed = 7;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const alphabet = ['a', 'é', '中', '😀', '\r'];
    for (let round = 0; round < 300; round++) {
      const count = 1 + rand(30);
      const lines = Array.from({ length: count }, (_, i) => {
        const body = Array.from({ length: rand(i % 5 === 0 ? 400 : 40) }, () => alphabet[rand(alphabet.length)]).join('');
        return i < count - 1 || rand(2) === 0 ? `${body}\n` : body;
      });
      const text = lines.join('');
      const max = 16 + rand(600);
      const out = truncateDebugOutput(text, max);
      if (bytes(text) <= max) {
        expect(out).toBe(text);
        continue;
      }
      expect(bytes(out)).toBeLessThanOrEqual(max);
      expect(out.endsWith('\n')).toBe(text.endsWith('\n'));
      const outLines = out.split(/(?<=\n)/);
      let cursor = 0;
      for (const line of outLines) {
        if (line === '…\n' && !lines.slice(cursor).includes(line)) continue;
        const idx = lines.findIndex((orig, i) => {
          if (i < cursor) return false;
          if (orig === line) return true;
          const nl = orig.endsWith('\n') ? '\n' : '';
          const body = line.slice(0, line.length - nl.length);
          if (i === lines.length - 1 && line.startsWith('…') && line.endsWith(nl)) {
            return orig.endsWith(body.slice(1) + nl); // 末行:… + 原行结尾
          }
          return line.endsWith(`…${nl}`) && orig.startsWith(line.slice(0, line.length - 1 - nl.length));
        });
        expect(idx).toBeGreaterThanOrEqual(0);
        if (idx === lines.length - 1 && out.length > 0) expect(outLines.at(-1)).toBe(line); // 末行只能在最后
        cursor = idx + 1;
      }
      expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/); // 不切开代理对
    }
  });

  it('末行(含只有一行)超长:… + 留结尾 + 原有换行;前面的行超长留开头 + …,后面的短行保留', () => {
    expect(truncateDebugOutput(`${'B'.repeat(100)}\n`, 20)).toBe(`…${'B'.repeat(16)}\n`);
    expect(truncateDebugOutput('B'.repeat(100), 20)).toBe(`…${'B'.repeat(17)}`);
    expect(truncateDebugOutput(`${'x'.repeat(50)}\r50%\r100%`, 12)).toBe('…\r50%\r100%'); // 进度条留最新
    expect(truncateDebugOutput(`ab${'😀'.repeat(10)}`, 12)).toBe(`…${'😀'.repeat(2)}`); // 不切开代理对
    expect(truncateDebugOutput(`${'A'.repeat(100)}\nSECOND\n`, 30)).toBe(`${'A'.repeat(19)}…\nSECOND\n`);
    expect(truncateDebugOutput(`HEAD\n${'T'.repeat(100)}`, 30)).toBe(`HEAD\n…${'T'.repeat(12)}`);
  });
});
