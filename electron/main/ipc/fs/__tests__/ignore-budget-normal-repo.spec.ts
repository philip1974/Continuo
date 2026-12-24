// BDD: quick-open / 忽略规则的时间预算不误伤正常大仓库;只折叠独占一段的 `**`(边界审计第 151 轮)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ignore from 'ignore';
import { afterAll, describe, expect, it } from 'vitest';
import { dropBacktrackingIgnoreRules, scanDir } from '../list-dir';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'ig-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('忽略规则:预算与折叠', () => {
  it('普通规则的大仓库(200 条规则 × 2 万个文件):扫描结果里不应出现被忽略的 node_modules / *.log', async () => {
    const rules = ['node_modules/', '*.log', 'dist/', 'build/', '.DS_Store', '*.tsbuildinfo', 'coverage/', '.env', '.env.*', '*.pid', '*.seed', '*.tgz', '.cache', '.next', 'out', '__pycache__/', '*.py[cod]', '*.so', '*.egg', '*.swp', '*~', '*.class', '*.o', '*.min.js', '*.map'];
    for (let i = rules.length; i < 200; i++) rules.push(`generated-${i}/*.tmp${i}`);
    writeFileSync(path.join(tmp, '.gitignore'), `${rules.join('\n')}\n`);
    for (let p = 0; p < 150; p++) {
      const dir = path.join(tmp, `pkg${p}`, 'src', 'components');
      mkdirSync(path.join(tmp, `pkg${p}`, 'node_modules'), { recursive: true });
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(tmp, `pkg${p}`, 'node_modules', 'dep.js'), '');
      writeFileSync(path.join(tmp, `pkg${p}`, 'debug.log'), '');
      for (let f = 0; f < 134; f++) writeFileSync(path.join(dir, `SomeComponentFile${f}.test.tsx`), '');
    }
    const r = await scanDir(tmp, { maxDepth: 20, useIgnoreFiles: true, withStats: false });
    const leaked = r.entries.filter((e) => e.path.includes('node_modules') || e.path.endsWith('.log')).length;
    expect(leaked).toBe(0);
  }, 120_000);

  it.each([
    ['a**/**/b', 'ax/k/q/b'],
    ['\\**/**/x', '*q/k/q/x'],
    ['x/**/**a', 'x/k/q/ba'],
  ])('折叠连续 ** 不改变规则语义:%s 仍忽略 %s', (rule, p) => {
    expect(ignore({ ignorecase: false }).add(rule).ignores(p)).toBe(true);
    expect(ignore({ ignorecase: false }).add(dropBacktrackingIgnoreRules(rule)).ignores(p)).toBe(true);
  });
});
