// BDD:主窗口建窗时采用哪份保存的几何(VSCode windowsStateHandler.getNewWindowState / doGetNewWindowState):
//   - 上次会话的全屏只在主动重启(插件安装后「立即重启」,VSCode wasRestarted)后恢复,否则按普通窗口(保存的普通矩形);
//   - 没有开着的主窗口时(macOS 关光窗口后点 Dock)新窗口沿用刚关掉的最后一个窗口的位置尺寸 / 最大化(VSCode lastClosedState)。
// 见同目录 README 第 1 条。
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { restoredWindowPlacement, type Rect } from '../../../electron/main/lib/window-state';
import { consumeRelaunchMarker, writeRelaunchMarker } from '../../../electron/main/lib/relaunch-marker';

const AREA: Rect = { x: 0, y: 25, width: 1920, height: 1055 };
const RECT: Rect = { x: 120, y: 90, width: 900, height: 600 };

const place = (o: Partial<Parameters<typeof restoredWindowPlacement>[0]>) =>
  restoredWindowPlacement({
    saved: undefined,
    lastClosed: undefined,
    hasOpenWindows: false,
    wasRestarted: false,
    workAreas: [AREA],
    ...o,
  });

describe('上次会话的全屏:只在主动重启后恢复', () => {
  it('普通启动:保存为全屏的窗口按普通窗口开在保存的普通矩形', () => {
    expect(place({ saved: { bounds: RECT, isFullScreen: true } })).toEqual({
      bounds: RECT,
      isMaximized: false,
      isFullScreen: false,
    });
  });

  it('主动重启:恢复全屏', () => {
    expect(place({ saved: { bounds: RECT, isFullScreen: true }, wasRestarted: true })?.isFullScreen).toBe(true);
  });

  it('最大化照常恢复(不受重启与否影响)', () => {
    expect(place({ saved: { bounds: RECT, isMaximized: true } })?.isMaximized).toBe(true);
  });
});

describe('没有开着的主窗口:沿用刚关掉的最后一个窗口', () => {
  it('无保存值、无开着的窗口 → 刚关窗口的矩形与最大化', () => {
    expect(place({ lastClosed: { bounds: RECT, isMaximized: true } })).toEqual({
      bounds: RECT,
      isMaximized: true,
      isFullScreen: false,
    });
  });

  it('刚关窗口是全屏:普通启动按普通窗口,主动重启后的进程里恢复全屏', () => {
    expect(place({ lastClosed: { bounds: RECT, isFullScreen: true } })?.isFullScreen).toBe(false);
    expect(place({ lastClosed: { bounds: RECT, isFullScreen: true }, wasRestarted: true })?.isFullScreen).toBe(true);
  });

  it('还有开着的主窗口 → 不沿用(调用方按新窗口默认尺寸 + 错开)', () => {
    expect(place({ lastClosed: { bounds: RECT }, hasOpenWindows: true })).toBeNull();
  });

  it('该窗口段自己有保存值时优先于刚关窗口(同 VSCode 已知文件夹的状态在前)', () => {
    const own = { x: 300, y: 200, width: 1000, height: 700 };
    expect(place({ saved: { bounds: own }, lastClosed: { bounds: RECT } })?.bounds).toEqual(own);
  });

  it('刚关窗口的矩形不在任何显示器上 → 不沿用', () => {
    expect(place({ lastClosed: { bounds: { x: 5000, y: 5000, width: 900, height: 600 } } })).toBeNull();
  });
});

describe('重启标记(VSCode lifecycle.quitAndRestart:重启前写入,下次启动读到即清除)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const tmp = () => {
    const d = mkdtempSync(join(tmpdir(), 'relaunch-marker-'));
    dirs.push(d);
    return d;
  };

  it('写入后读到一次即清除;没有标记 → false', () => {
    const dir = tmp();
    expect(consumeRelaunchMarker(dir)).toBe(false);
    writeRelaunchMarker(dir);
    expect(consumeRelaunchMarker(dir)).toBe(true);
    expect(consumeRelaunchMarker(dir)).toBe(false);
  });

  it('目录不存在时写入不抛', () => {
    expect(() => writeRelaunchMarker(join(tmp(), 'missing', 'deeper'))).not.toThrow();
  });
});

describe('接线', () => {
  const src = readFileSync(join(process.cwd(), 'electron/main/index.ts'), 'utf8');
  const body = (start: string) => {
    const s = src.slice(src.indexOf(start));
    return s.slice(0, s.indexOf('\n}\n'));
  };

  it('退出确定且要重启时,先写重启标记再 app.relaunch()', () => {
    expect(src).toMatch(/if \(quitGuard\.relaunchRequested\(\)\) \{\s*writeRelaunchMarker\(app\.getPath\('userData'\)\);\s*app\.relaunch\(\);/);
  });

  it('启动建窗前读取并清除重启标记', () => {
    const ready = src.slice(src.indexOf('app.whenReady().then('));
    const consume = ready.indexOf("wasRestarted = consumeRelaunchMarker(app.getPath('userData'))");
    expect(consume).toBeGreaterThan(-1);
    expect(consume).toBeLessThan(ready.indexOf('createRuntimeMainWindow('));
  });

  it('建窗位置经 restoredWindowPlacement;建出主窗口后清掉刚关窗口的状态', () => {
    expect(body('function initialWindowPlacement(')).toContain('restoredWindowPlacement(');
    expect(body('export function createMainWindow(')).toMatch(/lastClosedWindowState = undefined/);
  });

  it('非退出流程关掉最后一个主窗口时记下它的几何', () => {
    expect(body('export function createMainWindow(')).toMatch(
      /if \(!quitCommitted && windowSeqCount\(\) === 0\) lastClosedWindowState = knownWindowStates\.get\(seq\)/,
    );
  });
});
