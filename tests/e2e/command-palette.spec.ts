// 命令面板与 Quick Open 全局快捷键。
//
// 用 dispatchEvent 直接派发 keydown,绕过 Electron / OS 层可能的 Cmd/Ctrl+P
// 拦截(menu / 系统快捷键)。renderer 内 useQuickOpenHotkey + useCommandPaletteHotkey
// 只认平台主修饰键(mac = Cmd,其它 = Ctrl),只读 e.key,跑测时稳定。

import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/electron-app';
import { SETTINGS } from './helpers/settings';
import { COMMAND_SEARCH, QUICK_OPEN_SEARCH } from './helpers/palette';

const QUICK_OPEN_NO_WORKSPACE =
  /^(尚未打开文件夹。|You have not yet opened a folder\.|아직 폴더를 열지 않았습니다\.)$/;
const COMMAND_NO_MATCH = /^(无匹配命令|No matching commands|일치하는 명령어 없음)$/;

async function pressShortcut(
  window: Page,
  opts: { ctrl?: boolean; shift?: boolean; key: string },
): Promise<void> {
  await window.evaluate(
    ({ ctrl, shift, key }) => {
      // `ctrl` 表示「平台主修饰键」:mac = Cmd(meta),其它 = Ctrl(mac 上面板热键只认 Cmd)。
      const isMac = navigator.platform.toLowerCase().includes('mac');
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          ctrlKey: (ctrl ?? false) && !isMac,
          metaKey: (ctrl ?? false) && isMac,
          shiftKey: shift ?? false,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    opts,
  );
}

async function waitForShellReady(window: Page): Promise<void> {
  await expect(window.getByRole('button', { name: SETTINGS })).toBeVisible({
    timeout: 10_000,
  });
}

test('Ctrl+Shift+P 打开命令面板,Esc 关闭', async ({ window }) => {
  await waitForShellReady(window);
  await pressShortcut(window, { ctrl: true, shift: true, key: 'p' });

  const input = window.getByRole('combobox', { name: COMMAND_SEARCH });
  await expect(input).toBeVisible();

  await window.keyboard.press('Escape');
  await expect(input).toBeHidden();
});

test('Ctrl+P 打开 Quick Open(无 workspace 时显占位)', async ({ window }) => {
  await waitForShellReady(window);
  await pressShortcut(window, { ctrl: true, key: 'p' });

  const input = window.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
  await expect(input).toBeVisible();

  // 空态静态显示(DOM 顺序在常驻结果计数区之后);读屏经打开即挂着的计数区(aria-live=polite)读同一句
  await expect(window.getByText(QUICK_OPEN_NO_WORKSPACE).last()).toBeVisible();
  await expect(window.locator('.wm-modal-content [data-picker-visible-count]')).toHaveText(QUICK_OPEN_NO_WORKSPACE);

  await window.keyboard.press('Escape');
  await expect(input).toBeHidden();
});

test('命令面板输入 query → 列表过滤', async ({ window }) => {
  await waitForShellReady(window);
  await pressShortcut(window, { ctrl: true, shift: true, key: 'p' });
  const input = window.getByRole('combobox', { name: COMMAND_SEARCH });
  await expect(input).toBeVisible();

  const items = window.getByRole('listbox').getByRole('option');
  const total = await items.count();
  expect(total).toBeGreaterThan(0);

  const live = window.locator('.wm-modal-content [data-picker-visible-count]');
  await expect(live).toHaveAttribute('aria-live', 'polite');
  await expect(live).toHaveText(/^\d+ (个结果|results?)$|^결과 \d+개$/);
  await input.fill('zz_no_such_command_xx');
  await expect(window.getByText(COMMAND_NO_MATCH).last()).toBeVisible();
  await expect(live).toHaveText(COMMAND_NO_MATCH);

  await window.keyboard.press('Escape');
  await expect(input).toBeHidden();
});
