// BDD: workspace-search / 「包含 / 排除的文件」里连续的 `**/` 折叠成一个,不随个数高次回溯(边界审计第 148 轮)
import { describe, expect, it } from 'vitest';
import { compileGlobList } from '../../../electron/shared/workspace-search';

function elapsed(glob: string, relPath: string): number {
  const match = compileGlobList(glob)!;
  const t = performance.now();
  expect(match(relPath)).toBe(false);
  return performance.now() - t;
}

describe('搜索 glob 不做灾难性回溯', () => {
  it('连续 6 个 `**/` 对 40 级目录:即时返回', () => {
    expect(elapsed('**/'.repeat(6) + 'zz', 'a/'.repeat(40) + 'b')).toBeLessThan(50);
  });
  it('折叠不改语义:`**/**/a.ts` 与 `**/a.ts` 同', () => {
    const match = compileGlobList('**/**/a.ts')!;
    expect(match('a.ts')).toBe(true);
    expect(match('x/y/a.ts')).toBe(true);
    expect(match('x/ba.ts')).toBe(false);
    const tail = compileGlobList('src/**/**')!;
    expect(tail('src/x/y.ts')).toBe(true);
  });
});
