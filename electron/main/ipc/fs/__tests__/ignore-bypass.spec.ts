// BDD: quick-open / 忽略规则结构上限的两处绕过:前导空白 + `#`、跨 `/` 的方括号(边界审计第 154 轮)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scanDir } from '../list-dir';

const tmps: string[] = [];
const mk = (): string => {
  const t = mkdtempSync(path.join(os.tmpdir(), 'ignore-bypass-'));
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

describe('忽略规则结构上限的绕过', () => {
  it('前导空白 + # 的行不是注释(git / ignore 包都当规则):不应绕过星号上限', async () => {
    const tmp = mk();
    // 第 153 轮把 trim 后以 # 开头的行当注释原样保留:不数星号、不占条数名额
    writeFileSync(path.join(tmp, '.gitignore'), ' #*a*a*a*a*a*b\n');
    writeFileSync(path.join(tmp, ` #${'a'.repeat(90)}`), '');
    expect(await maxBlockOf(tmp)).toBeLessThan(500);
  }, 60_000);

  it('字符类不能跨 `/`(ignore 包的字符类不含斜杠):`[x/*a*…*b]` 里的星号是通配符,要计数', async () => {
    const tmp = mk();
    writeFileSync(path.join(tmp, '.gitignore'), '[x/*a*a*a*a*a*a*a*b]\n');
    mkdirSync(path.join(tmp, '[x'));
    writeFileSync(path.join(tmp, '[x', 'a'.repeat(70)), '');
    expect(await maxBlockOf(tmp)).toBeLessThan(500);
  }, 60_000);
});
