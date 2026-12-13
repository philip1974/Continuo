// BDD:多个主窗口都全屏时退出再启动(VSCode windowsStateHandler.saveWindowsState,electron#34367):macOS 同一显示器一次只能
// 恢复一个原生全屏窗口 → 退出保存时每块显示器只把一个窗口记为全屏(最后活动的窗口优先),其余记普通;主窗恢复全屏没生效时
// 复用 popout 的重试。见同目录 README 第 1 条。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fullScreenSeqsToDemote } from '../../../electron/main/lib/window-state';

const win = (seq: number, display: number | undefined, isFullScreen = true) => ({ seq, display, isFullScreen });

describe('退出保存:每块显示器只保留一个全屏窗口', () => {
  it('同一显示器多个全屏窗口 → 只有最后活动的那个记为全屏', () => {
    expect([...fullScreenSeqsToDemote([win(1, 7), win(2, 7), win(3, 7)], 2)]).toEqual([1, 3]);
  });

  it('最后活动窗口不是全屏 → 每块显示器按窗口顺序第一个全屏窗口保留', () => {
    expect([...fullScreenSeqsToDemote([win(1, 7, false), win(2, 7), win(3, 7)], 1)]).toEqual([3]);
  });

  it('不同显示器各保留一个;最后活动窗口所在显示器上的其它全屏窗口记普通', () => {
    const demoted = fullScreenSeqsToDemote([win(1, 7), win(2, 8), win(3, 8), win(4, 7)], 4);
    expect([...demoted].sort()).toEqual([1, 3]);
  });

  it('只有一个全屏窗口 / 没有全屏窗口 → 不改', () => {
    expect(fullScreenSeqsToDemote([win(1, 7), win(2, 7, false)], 2).size).toBe(0);
    expect(fullScreenSeqsToDemote([win(1, 7, false)], null).size).toBe(0);
  });
});

describe('接线', () => {
  const src = readFileSync(join(process.cwd(), 'electron/main/index.ts'), 'utf8');

  it('退出保存窗口几何时在 macOS 按显示器去掉多余的全屏(最后活动 = openSeqs 末尾)', () => {
    const persist = src.slice(src.indexOf('export async function persistWindowStates('));
    const body = persist.slice(0, persist.indexOf('\n}\n'));
    expect(body).toMatch(/process\.platform === 'darwin'[^]*fullScreenSeqsToDemote\(/);
    expect(body).toContain('openSeqs.at(-1)');
    // 记窗口几何时一并记下所在显示器
    const capture = src.slice(src.indexOf('function captureWindowState('));
    expect(capture.slice(0, capture.indexOf('\n}\n'))).toMatch(/screen\.getDisplayMatching\(win\.getBounds\(\)\)\.id/);
  });

  it('主窗恢复最大化 / 全屏复用 popout 的套用函数(全屏没进入就隔 1s 重试,最多 3 次)', () => {
    const create = src.slice(src.indexOf('export function createMainWindow('));
    expect(create.slice(0, create.indexOf('\n}\n'))).toMatch(
      /applyPopoutWindowMode\(\s*win,\s*placement\.isFullScreen \? 'fullscreen' : placement\.isMaximized \? 'maximized' : undefined,?\s*\)/,
    );
  });
});
