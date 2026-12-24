// BDD: external-link-trusted-domains / 解析不了的 http(s) 链接不免确认放行,直接拒绝(边界审计第 159 轮)
// 缺陷:以 http: / https: 开头、但 Node 的 new URL 解析失败的链接(isHttpUrl → false)跳过「打开外部网站?」确认,原样交给 shell.openExternal。
// Chromium 的 GURL 对纯 ASCII 主机不校验 punycode(`xn--a.evil.example` 在 GURL 下有效),主进程两个解析器不一致 → 不受信链接免确认打开。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const h = vi.hoisted(() => ({ userData: '', opened: [] as string[], boxes: 0 }));

vi.mock('../../../electron/main/lib/message-box-order', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../electron/main/lib/message-box-order')>()),
  hostMessageBoxPlatform: () => ({ platform: 'darwin', release: 24 }),
}));
vi.mock('electron', () => ({
  app: { getPath: () => h.userData, getLocale: () => 'en-US' },
  shell: {
    openExternal: vi.fn(async (u: string) => {
      h.opened.push(u);
    }),
  },
  dialog: {
    showMessageBox: vi.fn(async () => {
      h.boxes += 1;
      return { response: 3, checkboxChecked: false }; // 取消
    }),
  },
  clipboard: { writeText: () => undefined },
  BrowserWindow: class {},
  webContents: {},
}));
vi.mock('../../../electron/main/lib/menu-command', () => ({ sendMenuCommand: () => true }));

import { openExternalIfAllowed } from '../../../electron/main/services/shell.service';
import { _resetTrustedDomainsForTest } from '../../../electron/main/services/trusted-domains.service';

beforeEach(() => {
  h.userData = mkdtempSync(path.join(tmpdir(), 'r159b-'));
  h.opened = [];
  h.boxes = 0;
  _resetTrustedDomainsForTest();
});
afterEach(() => rmSync(h.userData, { recursive: true, force: true }));

describe('http(s) 链接解析失败时不得免确认交给系统', () => {
  it.each([
    'https://xn--a.evil.example/login',
    'https://a|b.evil.example/',
    'https://a^b.evil.example/',
    'https://a b.evil.example/',
    'https://a%b.evil.example/',
    'https://evil.example:99999/',
  ])('%s:未经确认(用户取消)不打开', async (url) => {
    await openExternalIfAllowed(url, null);
    // 要么拒绝(不弹框、不打开),要么弹框且取消后不打开;不能不弹框就打开
    expect(h.opened).toEqual([]);
  });
});
