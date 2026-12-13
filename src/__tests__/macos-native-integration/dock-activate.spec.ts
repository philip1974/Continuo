// BDD: macos-native-integration 第 1 条 —— 点 Dock 图标且没有可见窗口 → 开新的空白窗口(同「新建窗口」路径),否则不开。见同目录 README。
import { describe, expect, it, vi } from 'vitest';
import { handleDockActivate } from '../../../electron/main/lib/dock-activate';

describe('点 Dock 图标(app activate)', () => {
  it('没有可见窗口 → 开新窗口(经「新建窗口」同一入口)', () => {
    const openNewWindow = vi.fn();
    expect(handleDockActivate(false, { isQuitting: () => false, openNewWindow })).toBe(true);
    expect(openNewWindow).toHaveBeenCalledTimes(1);
  });

  it('有可见窗口 → 不开(系统把已有窗口带到前面)', () => {
    const openNewWindow = vi.fn();
    expect(handleDockActivate(true, { isQuitting: () => false, openNewWindow })).toBe(false);
    expect(openNewWindow).not.toHaveBeenCalled();
  });

  it('退出已确定(窗口正被隐藏 / 关闭)→ 不开', () => {
    const openNewWindow = vi.fn();
    expect(handleDockActivate(false, { isQuitting: () => true, openNewWindow })).toBe(false);
    expect(openNewWindow).not.toHaveBeenCalled();
  });
});
