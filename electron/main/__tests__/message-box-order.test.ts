// 原生消息框按钮顺序按平台调整(VSCode dialogMainUtils.massageMessageBoxOptions 移植),response 映射回调用方原下标。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageBoxPlatform } from '../lib/message-box-order';

const h = vi.hoisted(() => ({
  host: { platform: 'darwin', release: 24 } as MessageBoxPlatform,
  showMessageBox: vi.fn(),
}));
vi.mock('electron', () => ({ dialog: { showMessageBox: h.showMessageBox } }));
vi.mock('../lib/message-box-order', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/message-box-order')>()),
  hostMessageBoxPlatform: () => h.host,
}));

import { massageMessageBoxOptions } from '../lib/message-box-order';
import { showMessageBox } from '../lib/message-box';

const LINUX: MessageBoxPlatform = { platform: 'linux', release: 6 };
const MAC_14: MessageBoxPlatform = { platform: 'darwin', release: 23 };
const MAC_15: MessageBoxPlatform = { platform: 'darwin', release: 24 };
const WIN: MessageBoxPlatform = { platform: 'win32', release: 10 };

// 关窗未保存确认的形态:保存(默认)/ 不保存 / 取消(Esc)
const dirty = { message: 'm', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2 };

const order = (o: Parameters<typeof massageMessageBoxOptions>[0], host: MessageBoxPlatform) => {
  const r = massageMessageBoxOptions(o, host);
  return { buttons: r.options.buttons, defaultId: r.options.defaultId, cancelId: r.options.cancelId, map: r.buttonIndices };
};

describe('massageMessageBoxOptions', () => {
  it('Linux:取消放到下标 1 后整体倒序(取消在肯定操作左边,肯定操作最右且为默认)', () => {
    expect(order(dirty, LINUX)).toEqual({
      buttons: ["Don't Save", 'Cancel', 'Save'],
      defaultId: 2,
      cancelId: 1,
      map: [1, 2, 0],
    });
  });

  it('macOS 15 以下:取消放到下标 1,不倒序', () => {
    expect(order(dirty, MAC_14)).toEqual({
      buttons: ['Save', 'Cancel', "Don't Save"],
      defaultId: 0,
      cancelId: 1,
      map: [0, 2, 1],
    });
  });

  it('macOS 15+:顺序不变', () => {
    expect(order(dirty, MAC_15)).toEqual({ buttons: dirty.buttons, defaultId: 0, cancelId: 2, map: [0, 1, 2] });
  });

  it('Windows:取消放到最后(已在最后则不变)', () => {
    expect(order(dirty, WIN)).toEqual({ buttons: dirty.buttons, defaultId: 0, cancelId: 2, map: [0, 1, 2] });
    expect(order({ message: 'm', buttons: ['Cancel', 'A', 'B'], cancelId: 0 }, WIN)).toEqual({
      buttons: ['A', 'B', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      map: [1, 2, 0],
    });
  });

  it('调用方给的 defaultId 映射到调整后的位置(「关于」默认按钮保持「确定」)', () => {
    const about = { message: 'm', buttons: ['Copy', 'OK'], defaultId: 1, cancelId: 1 };
    expect(order(about, LINUX)).toEqual({ buttons: ['OK', 'Copy'], defaultId: 0, cancelId: 0, map: [1, 0] });
    expect(order(about, MAC_14)).toEqual({ buttons: ['Copy', 'OK'], defaultId: 1, cancelId: 1, map: [0, 1] });
    expect(order(about, WIN)).toEqual({ buttons: ['Copy', 'OK'], defaultId: 1, cancelId: 1, map: [0, 1] });
  });

  it('未给 cancelId → 最后一个按钮为取消(VSCode 默认);按钮不足两个原样返回', () => {
    expect(order({ message: 'm', buttons: ['Clear', 'Keep', 'Cancel'] }, MAC_14)).toMatchObject({
      buttons: ['Clear', 'Cancel', 'Keep'],
      cancelId: 1,
    });
    const single = { message: 'm', buttons: ['OK'] };
    expect(massageMessageBoxOptions(single, LINUX)).toEqual({ options: single, buttonIndices: [0] });
    const none = { type: 'error' as const, message: 'm' };
    expect(massageMessageBoxOptions(none, WIN).options).toBe(none);
  });

  it('不改调用方的选项对象', () => {
    const o = { ...dirty, buttons: [...dirty.buttons] };
    massageMessageBoxOptions(o, LINUX);
    expect(o).toEqual(dirty);
  });
});

describe('showMessageBox', () => {
  beforeEach(() => {
    h.showMessageBox.mockReset();
  });

  it.each([
    ['linux', LINUX],
    ['darwin<15', MAC_14],
    ['darwin≥15', MAC_15],
    ['win32', WIN],
  ] as const)('%s:用户点「不保存」→ 调用方拿到原下标 1;Esc(cancelId)→ 原取消下标 2', async (_n, host) => {
    h.host = host;
    let click: (o: { buttons: string[]; cancelId: number }) => number = (o) => o.buttons.indexOf("Don't Save");
    h.showMessageBox.mockImplementation(async (...args: unknown[]) => ({
      response: click(args[1] as { buttons: string[]; cancelId: number }),
      checkboxChecked: true,
    }));
    const parent = { isDestroyed: () => false };
    await expect(showMessageBox(parent as never, dirty)).resolves.toEqual({ response: 1, checkboxChecked: true });
    click = (o) => o.cancelId; // Esc
    expect((await showMessageBox(parent as never, dirty)).response).toBe(2);
  });

  it('没有父窗口 / 已销毁 → 独立对话框(单参调用)', async () => {
    h.host = MAC_15;
    h.showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false });
    await showMessageBox(null, dirty);
    await showMessageBox({ isDestroyed: () => true } as never, dirty);
    expect(h.showMessageBox.mock.calls.map((c) => c.length)).toEqual([1, 1]);
  });
});
