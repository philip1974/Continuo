// 终端右键菜单文案与键位(VSCode terminalMenus.ts TerminalInstanceContext):「清除」(不是命令面板的「清除终端」)、「全选」
// mac 显示 ⌘A(terminalActions.ts SelectAll 只 mac 绑定)且 ⌘A 确实全选。BDD: src/__tests__/terminal-vscode-parity/(第 9 条)
import { test, expect } from './fixtures/with-workspace';
import { TERMINAL_PANEL_TAB } from './helpers/editor';

const isMac = process.platform === 'darwin';
const CLEAR = /^(清除|Clear|지우기)(⌘K)?$/;
const SELECT_ALL = /^(全选|Select All|모두 선택)/;
const COPY = /^(复制|Copy|복사)/;

test('终端右键:「清除」文案;「全选」mac 显示 ⌘A,按 ⌘A 后「复制」可用', async ({ window }) => {
  await expect.poll(() => window.evaluate(() => globalThis.__continuoTest !== undefined), { timeout: 15_000 }).toBe(true);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, { timeout: 20_000 });
  const host = window.locator('[data-testid=terminal-panel-view-xterm-host]').first();
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? ''), { timeout: 15_000 })
    .not.toBe('');

  // 用 Shift+F10 打开(mac 鼠标右键会先选词,干扰下面「复制」可用与否的判断)
  await host.click();
  await window.keyboard.press('Shift+F10');
  const menu = window.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: CLEAR })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: COPY })).toBeDisabled();
  const selectAll = menu.getByRole('menuitem', { name: SELECT_ALL });
  if (isMac) await expect(selectAll).toContainText('⌘A');
  else await expect(selectAll.locator('.wm-menu-item__shortcut')).toHaveCount(0);
  await window.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  if (!isMac) return;
  // 菜单关闭后焦点回终端(Radix 在菜单卸载后的 setTimeout 里才还焦点,菜单消失的瞬间焦点仍在 body —— 先等焦点回来,
  // 否则 ⌘A 可能落在 body 上);⌘A 全选 → 再开菜单「复制」可用(提示的键位确实生效)
  await expect(host.locator('.xterm-helper-textarea')).toBeFocused();
  await window.keyboard.press('Meta+A');
  await window.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: COPY })).toBeEnabled();
  await window.keyboard.press('Escape');
});
