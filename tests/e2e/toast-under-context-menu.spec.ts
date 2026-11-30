// 通知 toast 与菜单 / 焦点环(BDD: src/__tests__/unified-toast-notification/ T23、high-contrast-theme/hc-tokens.spec.ts):
// 1. 右键菜单盖在 toast 之上(VSCode 上下文菜单在通知之上):与 toast 重叠的菜单项命中测试仍是菜单项,点得到。
// 2. 暗色 toast 内的键盘焦点环用等级色(对 toast 底 ≥ 3:1),不是在深色容器底上只有约 2.8:1 的通用焦点蓝。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { explorerTreeItem, openTreeItem } from './helpers/explorer';

async function showErrorToast(window: Page, workspaceRoot: string): Promise<void> {
  writeFileSync(path.join(workspaceRoot, 'bin.dat'), Buffer.from([0, 1, 2, 0xff, 0xfe, 0, 0x80, 0x81]));
  await openTreeItem(window, 'bin.dat');
  await expect(window.locator('.toast[data-level="error"]').first()).toBeVisible({ timeout: 10_000 });
}

test('toast 显示时右键菜单在其之上:与 toast 重叠的菜单项命中测试是菜单项本身', async ({ window, electronApp, workspaceRoot }) => {
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(640, 480));
  await expect.poll(() => window.evaluate(() => globalThis.innerHeight)).toBeLessThan(500);
  await showErrorToast(window, workspaceRoot);

  // 资源管理器行右键:菜单从行右侧展开、在矮窗口里向下贴边,与右下角的 toast 重叠
  const row = explorerTreeItem(window, 'README.md');
  const box = (await row.boundingBox())!;
  await window.mouse.click(box.x + box.width - 24, box.y + box.height / 2, { button: 'right' });
  const menu = window.getByRole('menu');
  await expect(menu).toBeVisible();

  const hits = await window.evaluate(() => {
    const toast = document.querySelector('.toast')!.getBoundingClientRect();
    return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((item) => {
      const b = item.getBoundingClientRect();
      const x = b.left + b.width / 2;
      const y = b.top + b.height / 2;
      const hit = document.elementFromPoint(x, y);
      const overToast = x >= toast.left && x <= toast.right && y >= toast.top && y <= toast.bottom;
      return { overToast, ok: hit !== null && (hit === item || item.contains(hit)) };
    });
  });
  // 前提:确有菜单项落在 toast 区域内
  expect(hits.some((h) => h.overToast)).toBe(true);
  expect(hits.filter((h) => !h.ok)).toEqual([]);
  await window.keyboard.press('Escape');
});

test('暗色:toast 内 × 的键盘焦点环颜色 = 等级色(--md-error),不是通用焦点蓝', async ({ window, workspaceRoot }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.theme', 'dark'));
  await expect(window.locator('html')).toHaveClass(/\bdark\b/);
  await showErrorToast(window, workspaceRoot);
  const dismiss = window.locator('.toast[data-level="error"] .toast__dismiss').first();
  // 键盘交互后再聚焦,:focus-visible 生效
  await window.keyboard.press('Shift');
  await dismiss.focus();
  const ring = await dismiss.evaluate((el) => {
    const probe = document.createElement('span');
    el.closest('.toast')!.appendChild(probe);
    probe.style.color = 'var(--md-error)';
    const level = getComputedStyle(probe).color;
    probe.style.color = 'var(--md-focus-ring)';
    const focusBlue = getComputedStyle(probe).color;
    probe.remove();
    const cs = getComputedStyle(el);
    return { focusVisible: el.matches(':focus-visible'), style: cs.outlineStyle, color: cs.outlineColor, level, focusBlue };
  });
  expect(ring.focusVisible).toBe(true);
  expect(ring.style).toBe('solid');
  expect(ring.color).toBe(ring.level);
  expect(ring.color).not.toBe(ring.focusBlue);
});
