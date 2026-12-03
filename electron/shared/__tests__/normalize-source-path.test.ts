import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeSourcePath } from '../normalize-source-path';

// 移植自 node:path,必须与其 posix / win32 normalize 逐字节一致(main 原先直接用 node:path)。
const ALPHABET = ['/', '\\', '.', '..', ':', 'a', 'C', 'c:', '?', 'COM1', 'con', 'b.js', ' ', 'é'];

function randomPath(next: () => number): string {
  const n = Math.floor(next() * 9);
  let out = '';
  for (let i = 0; i < n; i++) out += ALPHABET[Math.floor(next() * ALPHABET.length)];
  return out;
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('normalizeSourcePath', () => {
  it('posix:常见拼写与 node:path.posix.normalize 一致', () => {
    for (const p of ['/a/b/../c.js', '/a//b/./c.js', '/a/b/', '', '.', '..', '/..', 'a/../..', '/tmp/x/link.js']) {
      expect(normalizeSourcePath(p, false)).toBe(path.posix.normalize(p));
    }
  });

  it('win32:常见拼写与 node:path.win32.normalize 一致', () => {
    for (const p of ['C:/repo/sub/../a.js', 'c:\\repo\\\\a.js', '\\\\server\\share', '\\\\server\\share\\x\\..\\y', '\\\\?\\COM1:\\a', 'C:', 'C:a\\..\\..', 'con:x', 'a:b/c:']) {
      expect(normalizeSourcePath(p, true)).toBe(path.win32.normalize(p));
    }
  });

  it('随机输入与 node:path 对照(posix / win32)', () => {
    const next = lcg(20261203);
    for (let i = 0; i < 20000; i++) {
      const p = randomPath(next);
      expect(normalizeSourcePath(p, false), JSON.stringify(p)).toBe(path.posix.normalize(p));
      expect(normalizeSourcePath(p, true), JSON.stringify(p)).toBe(path.win32.normalize(p));
    }
  });
});
