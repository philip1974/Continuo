// BDD: editor-milkdown-roundtrip-safety / 双括号链接的快判是线性的:一长串 `[` 不卡住打开(边界审计第 150 轮)
import { describe, expect, it } from 'vitest';
import { quickMilkdownUnsafe } from '../../panels/Editor/milkdown-roundtrip-safety';

describe('Markdown 快判:双括号链接', () => {
  it.each([
    ['15 万个 `[`', '['.repeat(150_000)],
    ['一长串 `[` 后跟单个 `]`', `${'['.repeat(150_000)}]x`],
    ['`[[a]` 重复', '[[a]'.repeat(40_000)],
  ])('%s:1 秒内结束', (_name, doc) => {
    const t0 = performance.now();
    quickMilkdownUnsafe(doc);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('判定不变', () => {
    expect(quickMilkdownUnsafe('see [[Page]] here')).toBe(true);
    expect(quickMilkdownUnsafe('[[[[Page]]')).toBe(true);
    expect(quickMilkdownUnsafe('[[a] [[b]]')).toBe(true);
    expect(quickMilkdownUnsafe('a [[]] b')).toBe(false);
    expect(quickMilkdownUnsafe('a [[x] b')).toBe(false);
    expect(quickMilkdownUnsafe('a [[x')).toBe(false);
  });
});
