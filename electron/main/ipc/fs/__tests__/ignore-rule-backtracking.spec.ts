// BDD: quick-open / 忽略文件里一段多个 `*` 的规则不让主进程的扫描卡住(边界审计第 149 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dropBacktrackingIgnoreRules, scanDir } from '../list-dir';

let ws: string;
beforeEach(() => {
  ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-ig-')));
});
afterEach(() => rmSync(ws, { recursive: true, force: true }));

const run = async (stars: number, nameLen: number): Promise<number> => {
  writeFileSync(path.join(ws, '.gitignore'), `${'a*'.repeat(stars)}b\n`);
  mkdirSync(path.join(ws, 'd'), { recursive: true });
  writeFileSync(path.join(ws, 'd', 'a'.repeat(nameLen)), '');
  const t0 = performance.now();
  await scanDir(ws, { useIgnoreFiles: true, maxDepth: 5 });
  return performance.now() - t0;
};

describe('scanDir:.gitignore 多星号模式', () => {
  it('`a*`×5 + 200 字符文件名:扫描不应把主进程事件循环占住数秒', async () => {
    expect(await run(4, 100)).toBeLessThan(1000); // 小规模对照
    expect(await run(5, 200)).toBeLessThan(1000);
  }, 60_000);
  it('只丢弃一段里 `*` 组数超限的规则,其余规则与行号不变', () => {
    expect(dropBacktrackingIgnoreRules('*.log\na*a*a*a*b\n**/dist/**\n!keep*.*.*\nx/*a*b*c*d/y')).toBe(
      '*.log\n**/dist/**\n!keep*.*.*',
    );
  });
});
