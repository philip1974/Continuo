// BDD: quick-open / 忽略规则的回溯防护按结构限制、不计时:不被快匹配稀释,不误伤规则多的正常仓库(边界审计第 152 轮)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scanDir, splitIgnoreRules } from '../list-dir';

const tmps: string[] = [];
const mk = (): string => {
  const t = mkdtempSync(path.join(os.tmpdir(), 'ignore-limits-'));
  tmps.push(t);
  return t;
};
afterAll(() => {
  for (const t of tmps) rmSync(t, { recursive: true, force: true });
});

describe('忽略规则的结构上限', () => {
  it('病态规则与大量普通文件同层:慢匹配不应被平均值稀释而一直跑下去', async () => {
    const tmp = mk();
    writeFileSync(path.join(tmp, '.gitignore'), 'a*a*b\n');
    for (let d = 0; d < 20; d++) {
      const dir = path.join(tmp, `aa-normal${d}`);
      mkdirSync(dir);
      for (let f = 0; f < 500; f++) writeFileSync(path.join(dir, `File${f}.ts`), '');
    }
    mkdirSync(path.join(tmp, 'zz'));
    for (let f = 0; f < 300; f++) writeFileSync(path.join(tmp, 'zz', 'a'.repeat(250) + String(f).padStart(5, '0')), '');
    const t0 = performance.now();
    await scanDir(tmp, { maxDepth: 20, useIgnoreFiles: true, withStats: false });
    expect(performance.now() - t0).toBeLessThan(1500);
  }, 60_000);

  it('规则很多(4000 条普通规则)的正常仓库:被忽略的 *.log 不应冒出来', async () => {
    const tmp = mk();
    const rules = ['node_modules/', '*.log', 'dist/'];
    for (let i = rules.length; i < 4000; i++) rules.push(`generated-${i}/*.tmp${i}`);
    writeFileSync(path.join(tmp, '.gitignore'), `${rules.join('\n')}\n`);
    for (let p = 0; p < 40; p++) {
      const dir = path.join(tmp, `pkg${p}`, 'src');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(tmp, `pkg${p}`, 'debug.log'), '');
      for (let f = 0; f < 50; f++) writeFileSync(path.join(dir, `SomeComponentFile${f}.test.tsx`), '');
    }
    const r = await scanDir(tmp, { maxDepth: 20, useIgnoreFiles: true, withStats: false });
    expect(r.entries.filter((e) => e.path.endsWith('.log')).length).toBe(0);
  }, 60_000);

  it('非简单规则只对短路径判:长文件名 / 深路径上不生效,短路径照常', async () => {
    const tmp = mk();
    writeFileSync(path.join(tmp, '.gitignore'), 'gen*-*.ts\n*.log\n');
    const long = `gen-${'x'.repeat(120)}-1.ts`;
    const deep = path.join(tmp, ...Array.from({ length: 18 }, (_, i) => `d${i}`));
    mkdirSync(deep, { recursive: true });
    for (const f of ['gen1-a.ts', long, 'keep.ts', 'x.log']) writeFileSync(path.join(tmp, f), '');
    for (const f of ['gen1-a.ts', 'x.log']) writeFileSync(path.join(deep, f), '');
    const r = await scanDir(tmp, { maxDepth: 30, useIgnoreFiles: true, withStats: false });
    const files = r.entries
      .filter((e) => !e.isDirectory && e.name !== '.gitignore')
      .map((e) => path.relative(tmp, e.path))
      .sort();
    expect(files).toEqual([path.relative(tmp, path.join(deep, 'gen1-a.ts')), long, 'keep.ts'].sort());
  });

  it('规则分档', () => {
    const { all, simple } = splitIgnoreRules(
      ['*.log', '**/dist/**', '*.min.*.js', 'a*b*c*d', 'a/**/b/**/c/**/d/**/e', 'x/**/**/**/y', 'a\\*b\\*c\\*d'].join('\n'),
    );
    expect(all.split('\n')).toEqual(['*.log', '**/dist/**', '*.min.*.js', 'x/**/y', 'a\\*b\\*c\\*d']);
    expect(simple.split('\n')).toEqual(['*.log', '**/dist/**', 'x/**/y', 'a\\*b\\*c\\*d']);
  });
});
