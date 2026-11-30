// BDD:空编辑器组欢迎内容在矮 / 窄空间里的取舍(VSCode editorGroupWatermark:空间不足时隐藏条目,不溢出)。
// 纵向:先隐藏装饰图标,再从末尾起整行隐藏放不下的快捷项;横向:标签挤得看不见(不足约 3 字宽且不是整条标签)的行整行隐藏,
// 不只剩键帽。隐藏的行仍占列表的行间距(折叠成 0 高、不可见、inert),计算按实际布局计入。
import { describe, expect, it } from 'vitest';
import { fitWelcome, labelFits, type WelcomeFitMetrics } from '../../panels/Editor/welcome-fit';

const base: WelcomeFitMetrics = {
  available: 1000,
  gap: 16,
  iconHeight: 112,
  titleHeight: 24,
  rowHeight: 30,
  rowGap: 2,
  rowWidthOk: [true, true, true, true],
};
// 全部放下:112 + 16 + 24 + 16 + 4×30 + 3×2 = 294
const FULL = 294;

describe('fitWelcome:纵向', () => {
  it('空间足够 → 图标与全部行都显示', () => {
    expect(fitWelcome({ ...base, available: FULL })).toEqual({ icon: true, rows: [true, true, true, true] });
  });

  it('差 1px 放不下图标 → 先隐藏图标,行全部保留', () => {
    expect(fitWelcome({ ...base, available: FULL - 1 })).toEqual({ icon: false, rows: [true, true, true, true] });
  });

  it('去掉图标后仍放不下 → 从末尾起整行隐藏', () => {
    // 无图标:24 + 16 + k×30 + 3×2;k=2 → 106,k=3 → 136
    expect(fitWelcome({ ...base, available: 135 })).toEqual({ icon: false, rows: [true, true, false, false] });
    expect(fitWelcome({ ...base, available: 136 })).toEqual({ icon: false, rows: [true, true, true, false] });
  });

  it('连一行都放不下 → 只留标题', () => {
    expect(fitWelcome({ ...base, available: 60 })).toEqual({ icon: false, rows: [false, false, false, false] });
  });
});

describe('fitWelcome:横向挤掉的行', () => {
  it('标签放不下的行整行隐藏,不占纵向名额;图标按剩余行判断', () => {
    const m = { ...base, rowWidthOk: [true, false, true, true] };
    expect(fitWelcome({ ...m, available: FULL - 30 })).toEqual({ icon: true, rows: [true, false, true, true] });
    // 无图标、两行:24 + 16 + 2×30 + 3×2 = 106
    expect(fitWelcome({ ...m, available: 106 })).toEqual({ icon: false, rows: [true, false, true, false] });
  });
});

describe('labelFits', () => {
  it('整条标签放得下 → 是', () => {
    expect(labelFits(40, 40, 13)).toBe(true);
  });
  it('截断但仍有至少 3 字宽 → 是;不足 3 字宽(含 0 宽)→ 否', () => {
    expect(labelFits(39, 120, 13)).toBe(true);
    expect(labelFits(38, 120, 13)).toBe(false);
    expect(labelFits(0, 120, 13)).toBe(false);
  });
  it('本身很短的标签(不足 3 字宽)完整显示时 → 是', () => {
    expect(labelFits(20, 20, 13)).toBe(true);
  });
});
