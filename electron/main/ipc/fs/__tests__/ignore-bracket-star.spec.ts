// BDD: quick-open / 忽略规则结构上限:方括号里的星号在 ignore 包里仍是通配符(边界审计第 155 轮)
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ignore from 'ignore';
import { afterAll, describe, expect, it } from 'vitest';
import { scanDir, splitIgnoreRules } from '../list-dir';

const tmps: string[] = [];
const mk = (): string => {
  const t = mkdtempSync(path.join(os.tmpdir(), 'ignore-bracket-star-'));
  tmps.push(t);
  return t;
};
afterAll(() => {
  for (const t of tmps) rmSync(t, { recursive: true, force: true });
});

/** 扫描期间事件循环的最长连续阻塞(毫秒)。 */
async function maxBlockOf(tmp: string): Promise<number> {
  let last = performance.now();
  let maxBlock = 0;
  let on = true;
  const tick = (): void => {
    const now = performance.now();
    maxBlock = Math.max(maxBlock, now - last);
    last = now;
    if (on) setImmediate(tick);
  };
  setImmediate(tick);
  await scanDir(tmp, { maxDepth: 200, useIgnoreFiles: true, withStats: false });
  on = false;
  return Math.max(maxBlock, performance.now() - last);
}

describe('忽略规则结构上限:方括号里的星号', () => {
  it('`[a*a*a*a*a*a*a*a*b]` 在 ignore 包里编出 8 个通配段:不应作为规则生效', () => {
    const rule = '[a*a*a*a*a*a*a*a*b]';
    const kept = splitIgnoreRules(rule).all;
    const source = kept === '' ? '' : String(ignore().add(kept).test('x').rule?.pattern ?? '') && rule;
    expect(kept, `保留了 ${source}`).toBe('');
  });

  it('`[a*a*a*a*a*a*a*a*b]` + 44 个 a 的文件名:扫描不应长时间占住主进程', async () => {
    const tmp = mk();
    writeFileSync(path.join(tmp, '.gitignore'), '[a*a*a*a*a*a*a*a*b]\n');
    writeFileSync(path.join(tmp, 'a'.repeat(Number(process.env.IGNORE_SPEC_N ?? 44))), '');
    const block = await maxBlockOf(tmp);
    expect(block).toBeLessThan(500);
  }, 100_000);
});
