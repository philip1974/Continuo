// @vitest-environment node
// 外部改了 user-settings.json 的 general.language(运行中重读):没有发起窗口来推 main,由 main 自己对齐 locale 并广播
//(VSCode 外部改 settings.json 同样按新值生效)。此前设置页显示新语言、界面停在旧语言直到重启。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  reloaded: null as null | ((scope: 'settings' | 'keybindings', record: Record<string, unknown>) => void),
  locale: 'en' as string,
  setCurrentLocale: vi.fn(async (l: string) => {
    h.locale = l;
    return 1;
  }),
  broadcast: vi.fn(),
}));
vi.mock('../../../electron/main/safe-handle', () => ({ safeHandle: vi.fn() }));
vi.mock('../../../electron/main/lib/broadcast', () => ({ broadcastToWindows: h.broadcast }));
vi.mock('../../../electron/main/services/settings.service', () => ({
  getCurrentLocale: () => h.locale,
  getSystemDefaultLocale: () => 'ko',
  setCurrentLocale: h.setCurrentLocale,
  commitSetLocaleGen: () => true,
}));
vi.mock('../../../electron/main/services/user-settings.service', () => ({
  LANGUAGE_SETTING_ID: 'general.language',
  onUserSettingsReloadedFromDisk: (cb: typeof h.reloaded) => {
    h.reloaded = cb;
    return () => {};
  },
}));

import { registerI18nIpc } from '../../../electron/main/ipc/i18n.ipc';

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.locale = 'en';
  h.setCurrentLocale.mockClear();
  h.broadcast.mockClear();
  registerI18nIpc();
});

describe('外部改 general.language → main 对齐 locale', () => {
  it('重读到新语言 → 写 locale 并广播;与当前相同 / 别的范围 → 不动', async () => {
    h.reloaded!('settings', { 'general.language': 'zh' });
    await flush();
    expect(h.setCurrentLocale).toHaveBeenCalledWith('zh');
    expect(h.broadcast).toHaveBeenCalledTimes(1);
    h.reloaded!('settings', { 'general.language': 'zh' });
    h.reloaded!('keybindings', { 'general.language': 'en' });
    await flush();
    expect(h.setCurrentLocale).toHaveBeenCalledTimes(1);
  });
  it('删掉 / 不合法 → 系统默认', async () => {
    h.reloaded!('settings', {});
    await flush();
    expect(h.setCurrentLocale).toHaveBeenLastCalledWith('ko');
    h.locale = 'en';
    h.reloaded!('settings', { 'general.language': 'fr' });
    await flush();
    expect(h.setCurrentLocale).toHaveBeenLastCalledWith('ko');
  });
});
