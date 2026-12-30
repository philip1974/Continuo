// @vitest-environment jsdom
// BDD: workspace-search / 批量清理用的 sameOrInsideAnyOf(先算比较键:单个 base 比前缀、多个建 Set 查祖先键)与逐个
// isSameOrInsidePath 两两比较结果完全一致 —— POSIX / 盘符 / UNC / `\` 文件名 / 大小写 / 尾部分隔符 / 根 / 同名前缀,
// macOS 与 Windows 两种 runtime。(边界审计第 350 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { isSameOrInsidePath, sameOrInsideAnyOf } from '../../lib/path-cross';

const original = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
afterEach(() => {
  if (original) Object.defineProperty(window.navigator, 'platform', original);
  else delete (window.navigator as { platform?: string }).platform;
});

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const PARTS = ['a', 'A', 'b', 'bc', 'B', 'x.ts', '..', 'a\\b', ''];
const ROOTS = ['/', '/w/', 'C:\\', 'c:/', '\\\\srv\\share\\', 'C:', '', '//'];

function randomPath(r: () => number): string {
  const root = ROOTS[Math.floor(r() * ROOTS.length)]!;
  const n = Math.floor(r() * 4);
  const seps = ['/', '\\', '//'];
  let p = root;
  for (let i = 0; i < n; i++) {
    p += PARTS[Math.floor(r() * PARTS.length)]!;
    if (i < n - 1 || r() < 0.2) p += seps[Math.floor(r() * seps.length)]!;
  }
  return p;
}

describe.each(['MacIntel', 'Win32'])('%s', (platform) => {
  it('与两两 isSameOrInsidePath 一致(带种子随机,单个与多个 base)', () => {
    Object.defineProperty(window.navigator, 'platform', { value: platform, configurable: true });
    const r = rng(platform === 'Win32' ? 7 : 3);
    let mismatches = 0;
    let covered = 0;
    for (let t = 0; t < 3000; t++) {
      const bases = Array.from({ length: Math.floor(r() * 4) }, () => randomPath(r));
      const path = r() < 0.4 && bases.length > 0 ? bases[0]! + ['', '/x', '\\x', 'x'][Math.floor(r() * 4)]! : randomPath(r);
      const expected = bases.some((b) => isSameOrInsidePath(b, path));
      if (expected) covered++;
      if (sameOrInsideAnyOf(bases)(path) !== expected) mismatches++;
    }
    expect(covered).toBeGreaterThan(300);
    expect(mismatches).toBe(0);
  });

  it('典型:同名前缀不算在内、尾部分隔符等价、根覆盖一切', () => {
    Object.defineProperty(window.navigator, 'platform', { value: platform, configurable: true });
    expect(sameOrInsideAnyOf(['/w/a'])('/w/ab')).toBe(false);
    expect(sameOrInsideAnyOf(['/w/a/'])('/w/a/x')).toBe(true);
    expect(sameOrInsideAnyOf(['/w/a'])('/w/a')).toBe(true);
    expect(sameOrInsideAnyOf(['/'])('/anything')).toBe(true);
    expect(sameOrInsideAnyOf([])('/w')).toBe(false);
    expect(sameOrInsideAnyOf(['/w/a', '/w/b'])('/w/b/c')).toBe(true);
  });
});
