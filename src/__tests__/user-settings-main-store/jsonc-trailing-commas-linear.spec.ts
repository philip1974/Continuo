// BDD: user-settings-main-store / 带注释 JSON 的尾逗号处理是线性的(边界审计第 150 轮)
import { describe, expect, it } from 'vitest';
import { parseJsoncText } from '../../../electron/shared/parse-json-text';

describe('parseJsoncText:尾逗号', () => {
  it('8 万个尾逗号(400KB)1 秒内解析完,结果正确', () => {
    const src = `[${'[1,],'.repeat(80_000)}1]`;
    const t0 = performance.now();
    const parsed = parseJsoncText(src) as unknown[];
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(parsed).toHaveLength(80_001);
    expect(parsed[0]).toEqual([1]);
  });

  it('尾逗号、注释、字符串里的逗号混排', () => {
    expect(parseJsoncText('{ "a": [1, 2, /* x */ ], // c\n "b": ",]", }')).toEqual({ a: [1, 2], b: ',]' });
  });
});
