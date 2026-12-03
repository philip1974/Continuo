// 代码编辑器 Tab 缩进 / Esc+Tab 移出;F6 / ⇧F6 在 dock 组 / 状态栏 / 活动栏 / 侧栏间循环(VSCode 同),空编辑区也可达;
// 弹出子窗关闭后编辑器获焦;活动栏「资源管理器」显示侧栏时聚焦文件树;空态调试面板焦点落空态容器。
// BDD: src/__tests__/keyboard-focus-parity/
import { test, expect } from './fixtures/with-workspace';
import { DOCK_POPOUT } from './helpers/editor';
import { EXPLORER_TOGGLE } from './helpers/explorer';

const RUN_DEBUG = /^(运行和调试|Run and Debug|실행 및 디버그)$/;
const DEBUG_EMPTY = /^(无调试会话|No debug session|디버그 세션 없음)$/;

test('代码编辑器:Tab 缩进、⇧Tab 反缩进,焦点留在编辑器;Esc 后 Tab 移出编辑器', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeFocused({ timeout: 5_000 });
  await window.keyboard.press('ControlOrMeta+Home');

  await window.keyboard.press('Tab');
  await expect(cm).toBeFocused();
  await expect(window.locator('.cm-line').first()).toHaveText(/^\s+export const a/);
  await window.keyboard.press('Shift+Tab');
  await expect(window.locator('.cm-line').first()).toHaveText(/^export const a/);

  await window.keyboard.press('Escape');
  await window.keyboard.press('Tab');
  await expect(cm).not.toBeFocused();
  await expect(window.locator('.cm-line').first()).toHaveText(/^export const a/);
});

test('编辑器里 F6 → 状态栏 → 活动栏 → 侧栏(Explorer 树)→ 回编辑器;⇧F6 反向', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeFocused({ timeout: 5_000 });

  const inPart = (part: string) =>
    window.evaluate((p) => Boolean(document.activeElement?.closest(`[data-workbench-part="${p}"]`)), part);

  await window.keyboard.press('F6');
  await expect.poll(() => inPart('statusbar')).toBe(true);
  await window.keyboard.press('F6');
  await expect.poll(() => inPart('activitybar')).toBe(true);
  await window.keyboard.press('F6');
  await expect.poll(() => inPart('sidebar')).toBe(true);
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await window.keyboard.press('F6');
  await expect(cm).toBeFocused();

  await window.keyboard.press('Shift+F6');
  await expect.poll(() => inPart('sidebar')).toBe(true);
  await window.keyboard.press('Shift+F6');
  await expect.poll(() => inPart('activitybar')).toBe(true);
  await window.keyboard.press('Shift+F6');
  await expect.poll(() => inPart('statusbar')).toBe(true);
  await window.keyboard.press('Shift+F6');
  await expect(cm).toBeFocused();
});

test('编辑区为空(没有打开的文件)时 F6 从侧栏进编辑区:焦点落到空编辑器组(VSCode 同)', async ({ window }) => {
  // Editor 面板是 lazy chunk:等空编辑器(Welcome)渲染出来
  await expect(window.locator('[data-editor-panel-root]')).toBeVisible({ timeout: 10_000 });
  await window.locator('text=src').first().click();
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');

  await window.keyboard.press('F6');
  await expect
    .poll(() => window.evaluate(() => document.activeElement?.hasAttribute('data-editor-panel-root') ?? false))
    .toBe(true);
});

test('编辑器获焦时弹出到独立窗口,关掉子窗(BrowserWindow.close)→ 编辑器回主窗并获焦,可直接打字', async ({
  electronApp,
  window,
}) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeFocused({ timeout: 5_000 });

  const childOpened = electronApp.waitForEvent('window', { timeout: 10_000 });
  await window.getByRole('button', { name: DOCK_POPOUT }).first().click();
  const child = await childOpened;
  await expect(child.locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });

  // 等价于点子窗关闭按钮(触发 beforeunload,dockview 据此收回面板);Playwright page.close() 不触发它。
  await electronApp.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) if (w.webContents.getURL().includes('popout=1')) w.close();
  });
  await expect.poll(() => electronApp.windows().length).toBe(1);

  await expect(cm).toBeFocused({ timeout: 5_000 });
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.type('X');
  await expect(window.locator('.cm-line').first()).toHaveText(/^Xexport const a/);
});

test('F6 到状态栏按钮:焦点环是 focus-ring 蓝(VSCode focusBorder),不是系统强调色', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  await expect(window.locator('.cm-content')).toBeFocused({ timeout: 10_000 });

  await window.keyboard.press('F6');
  // 第一个停靠点可能是无动作的 role=button 文字项(工作区名;同 VSCode 在 roving 里)
  const focused = window.locator('footer[data-workbench-part="statusbar"] :is(button, [role="button"]):focus');
  await expect(focused).toHaveCount(1);
  // 按钮带 transition-colors(含 outline-color),轮询到过渡结束。
  await expect
    .poll(() =>
      focused.evaluate((el) => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--md-focus-ring)';
        document.body.appendChild(probe);
        const ring = getComputedStyle(probe).color;
        probe.remove();
        const s = getComputedStyle(el);
        return `${s.outlineStyle} ${s.outlineColor}` === `solid ${ring}`;
      }),
    )
    .toBe(true);
});

// VSCode ViewContainerActivityAction.run:侧栏显示且是该视图 → 隐藏;否则 openPaneComposite(id, focus=true)
test('活动栏「资源管理器」按 Enter 隐藏侧栏(焦点留按钮),再按 Enter 显示 → 焦点进文件树', async ({ window }) => {
  await expect(window.getByRole('treeitem').first()).toBeVisible({ timeout: 10_000 });
  const explorer = window.locator('[data-workbench-part="activitybar"]').getByRole('button', { name: EXPLORER_TOGGLE });
  await explorer.focus();
  await window.keyboard.press('Enter');
  await expect(explorer).toHaveAttribute('aria-pressed', 'false');
  await expect(explorer).toBeFocused();
  await window.keyboard.press('Enter');
  await expect(explorer).toHaveAttribute('aria-pressed', 'true');
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem', { timeout: 5_000 });
});

// VSCode ViewWelcomeController.focus:打开视图聚焦欢迎区容器;Continuo 空态主操作「复制 MCP 配置」不抢焦点(再按 Enter 会覆盖剪贴板)
test('活动栏「运行和调试」打开空态调试面板 → 焦点落空态容器,不落「复制 MCP 配置」按钮', async ({ window }) => {
  await window.locator('[data-workbench-part="activitybar"]').getByRole('button', { name: RUN_DEBUG }).click();
  const region = window.getByRole('region', { name: DEBUG_EMPTY });
  await expect(region).toBeVisible({ timeout: 10_000 });
  await expect(region).toBeFocused({ timeout: 5_000 });
});
