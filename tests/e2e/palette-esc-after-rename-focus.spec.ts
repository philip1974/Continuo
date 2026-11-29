// 资源管理器重命名输入框开着时打开命令面板,Esc 关面板 → 焦点回到资源管理器树(BDD:src/__tests__/design-system-modal「焦点」)。
// 第八十七轮审计 B:输入框随命令面板打开失焦即提交重命名并卸载,Modal 还原焦点时原元素已不在,焦点落到 body。
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { COMMAND_SEARCH } from './helpers/palette';
import { explorerTreeItem } from './helpers/explorer';

test('重命名中按 ⇧⌘P 打开命令面板 → Esc → 焦点回到树的当前行,不落到 body', async ({ window, workspaceRoot }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await explorerTreeItem(window, 'README.md').click();
  await window.keyboard.press('F2');
  const input = window.locator('input:focus');
  await expect(input).toBeVisible({ timeout: 5_000 });
  await window.keyboard.press('ControlOrMeta+a');
  await window.keyboard.type('R2.md');
  await window.keyboard.press('ControlOrMeta+Shift+p');
  await expect(window.getByRole('combobox', { name: COMMAND_SEARCH }).or(window.getByPlaceholder(COMMAND_SEARCH))).toBeVisible();
  // 失焦即提交(VSCode 同):新名字落盘
  await expect.poll(() => stat(path.join(workspaceRoot, 'R2.md')).then(() => true, () => false)).toBe(true);
  await window.waitForTimeout(300);
  await window.keyboard.press('Escape');
  await expect(window.locator('.wm-modal-content')).toHaveCount(0);
  await expect
    .poll(() => window.evaluate(() => {
      const el = document.activeElement;
      return el === null || el === document.body ? 'body' : el.closest('[role=tree]') ? `tree:${el.getAttribute('role')}` : el.tagName;
    }))
    .toBe('tree:treeitem');
  // 焦点在树上:↑ / ↓ 照常移动当前行
  await window.keyboard.press('ArrowDown');
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('[role=tree]') !== null)).toBe(true);
});
