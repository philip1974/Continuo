// BDD: quick-open / 忽略规则的回溯防护:连续 `**` 折叠、字面星号不计、每层匹配时间预算(边界审计第 150 轮)
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dropBacktrackingIgnoreRules, scanDir } from '../list-dir';

let ws = '';
beforeEach(() => {
  ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-ig-')));
});
afterEach(() => rmSync(ws, { recursive: true, force: true }));

const scanMs = async (): Promise<number> => {
  const t0 = performance.now();
  await scanDir(ws, { useIgnoreFiles: true, maxDepth: 64 });
  return performance.now() - t0;
};

describe('scanDir:上限之内的回溯写法', () => {
  it('连续 10 个 `/**`(每段只有一组星)+ 24 层目录:扫描不应占住主进程数秒', async () => {
    writeFileSync(path.join(ws, '.gitignore'), `a${'/**'.repeat(10)}/b\n`);
    mkdirSync(path.join(ws, 'a', ...Array.from({ length: 24 }, () => 'x')), { recursive: true });
    expect(await scanMs()).toBeLessThan(1000);
  }, 120_000);
  it('一段 3 组星(上限之内)× 300 个 255 字符文件名:扫描不应占住主进程数秒', async () => {
    writeFileSync(path.join(ws, '.gitignore'), 'a*a*a*b\n');
    mkdirSync(path.join(ws, 'd'));
    for (let i = 0; i < 300; i++) writeFileSync(path.join(ws, 'd', 'a'.repeat(251) + String(i).padStart(4, '0')), '');
    expect(await scanMs()).toBeLessThan(1000);
  }, 120_000);
});

describe('dropBacktrackingIgnoreRules:字面量星号不计入', () => {
  it('a\\*b\\*c\\*d\\*e 保留(行尾的 `\\*` 之外都是字面量)', () => {
    expect(dropBacktrackingIgnoreRules('a\\*b\\*c\\*d\\*e')).toBe('a\\*b\\*c\\*d\\*e');
  });
  it('a[*]b[*]c[*]d[*]e 丢弃(ignore 包先换星号、后认字符类:方括号里的星号仍是通配符;第 155 轮)', () => {
    expect(dropBacktrackingIgnoreRules('a[*]b[*]c[*]d[*]e')).toBe('');
  });
  it.each(['*.log', '**/dist/**', '*.min.*.js', '!keep*.*', 'a/**/b/**/c', '*.log  ', '*.log\r\n**/dist/**\r\n'])(
    '对照:%s 保留',
    (rule) => {
      expect(dropBacktrackingIgnoreRules(rule)).toBe(rule);
    },
  );
});
