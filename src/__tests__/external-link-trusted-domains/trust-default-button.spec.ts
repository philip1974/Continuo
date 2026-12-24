// BDD: external-link-trusted-domains / 只剩「信任所有域」一项时它不是默认按钮(边界审计第 162 轮)
// BDD: external-link-trusted-domains / 「配置受信任的域」只剩「信任所有域」一项时,默认按钮(回车)不得是「信任所有域」(第 162 轮复审)
// 第 161 轮让双尾点主机 / 主机名含 * 的链接只给「信任所有域」;configureTrustedDomains 的 defaultId 固定为 0,于是这类链接的
// 选择框里回车 = 关闭全部链接保护(修复前第一项是「信任 <该源>」)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

interface Box {
  buttons: string[];
  defaultId?: number;
  cancelId?: number;
}
const h = vi.hoisted(() => ({ userData: '', opened: [] as string[], boxes: [] as Box[], responses: [] as number[] }));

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
    showMessageBox: vi.fn(async (...args: unknown[]) => {
      h.boxes.push(args[args.length - 1] as Box);
      return { response: h.responses.shift() ?? 0, checkboxChecked: false };
    }),
  },
  clipboard: { writeText: () => undefined },
  BrowserWindow: class {},
  webContents: {},
}));
vi.mock('../../../electron/main/lib/menu-command', () => ({ sendMenuCommand: () => true }));

import { openExternalIfAllowed } from '../../../electron/main/services/shell.service';
import { _resetTrustedDomainsForTest, getUserTrustedDomains } from '../../../electron/main/services/trusted-domains.service';
import { en } from '../../../electron/shared/i18n-locales/en';

beforeEach(() => {
  h.userData = mkdtempSync(path.join(tmpdir(), 'trusted-domains-r162-'));
  h.opened = [];
  h.boxes = [];
  h.responses = [];
  _resetTrustedDomainsForTest();
});
afterEach(() => rmSync(h.userData, { recursive: true, force: true }));

/** 走到「配置受信任的域」选择框并取消,返回该框。 */
async function trustBoxFor(url: string): Promise<Box> {
  h.responses = [2, 99];
  await openExternalIfAllowed(url);
  expect(h.boxes).toHaveLength(2);
  return h.boxes[1]!;
}

describe('「配置受信任的域」的默认按钮', () => {
  it('普通链接(对照):默认按钮是「信任 <该源>」', async () => {
    const box = await trustBoxFor('https://docs.example.com/guide');
    expect(box.buttons[box.defaultId ?? 0]).toBe(en['link.trust.origin'].replace('{origin}', 'https://docs.example.com'));
  });

  for (const url of ['https://docs.example.com../guide', 'https://*.com/x', 'https://a*b.com/x']) {
    it(`${url}:默认按钮不是「信任所有域」`, async () => {
      const box = await trustBoxFor(url);
      expect(box.buttons).toContain(en['link.trust.all']);
      expect(box.buttons[box.defaultId ?? 0]).not.toBe(en['link.trust.all']);
    });
  }

  it('https://*.com/x:在选择框里直接回车(默认按钮)不应把 * 写进受信列表', async () => {
    h.responses = [2, 99]; // 先走一遍只为拿到选择框(99 = 不选任何项)
    await openExternalIfAllowed('https://*.com/x');
    const box = h.boxes[1]!;
    h.boxes = [];
    // 回车 = 默认按钮
    h.responses = [2, box.defaultId ?? 0];
    await openExternalIfAllowed('https://*.com/x');
    expect(await getUserTrustedDomains()).not.toContain('*');
  });
});
