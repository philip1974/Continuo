// @vitest-environment jsdom
// BDD: editor-text-commands / 控制字符(tab、零宽空格、行分隔符等 GCB=Control)后紧跟组合字符(Extend)或 ZWJ、ZWJ 后紧跟控制字符,
//   都在两者之间断开:UAX #29 GB4 / GB5「Control ÷」「÷ Control」优先于 GB9「× Extend / ZWJ」(VSCode breakBetweenGraphemeBreakType
//   先判 GB4 / GB5)。上游 find-cluster-break 先判 Extend / ZWJ 不断开 —— `\t\u0301` 被当成一簇。
// 需加进 vitest.config.ts 的 CODEMIRROR_PATCHED_INCLUDE(依赖 find-cluster-break 构建期补丁)。(边界审计第 341 轮)
import { describe, expect, it } from 'vitest';
import { findClusterBreak } from '@codemirror/state';

describe('控制字符两侧总断开,先于 Extend / ZWJ', () => {
  it.each([
    ['tab + 组合重音', '\t\u0301x', [1, 2]],
    ['零宽空格 + 组合重音', '\u200B\u0301x', [1, 2]],
    ['行分隔符 + 组合重音', '\u2028\u0301x', [1, 2]],
    ['tab + 标签字符', '\t\u{E0067}x', [1, 3]],
    ['ZWJ + tab', '\u200D\tx', [1, 2]],
  ])('%s:→ 的前两个断点', (_name, text, expected) => {
    const first = findClusterBreak(text, 0);
    expect([first, findClusterBreak(text, first)]).toEqual(expected);
  });

  // ZWJ 之后另起与否属上游「ZWJ 两侧不断开」的既有行为,这里只看 tab 处断开
  it('tab + ZWJ:tab 后断开', () => {
    expect(findClusterBreak('\t\u200Dx', 0)).toBe(1);
  });

  it('← 与 → 断点一致', () => {
    const text = '\t\u0301x';
    expect(findClusterBreak(text, 3, false)).toBe(2);
    expect(findClusterBreak(text, 2, false)).toBe(1);
  });

  it('普通字符后的组合字符、emoji ZWJ 序列不受影响', () => {
    expect(findClusterBreak('e\u0301x', 0)).toBe(2);
    expect(findClusterBreak('👩\u200D👩x', 0)).toBe(5);
  });
});
