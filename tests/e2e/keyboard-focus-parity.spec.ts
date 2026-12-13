// 代码编辑器 Tab 缩进 / Esc+Tab 移出 / 切换常驻「Tab 移动焦点」(代码编辑器与 Markdown 代码块);F6 / ⇧F6 在 dock 组 / 状态栏 / 活动栏 / 侧栏间循环(VSCode 同),空编辑区也可达;
// 弹出子窗关闭后编辑器获焦;活动栏「资源管理器」显示侧栏时聚焦文件树;空态调试面板焦点落空态容器。
// BDD: src/__tests__/keyboard-focus-parity/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CDPSession } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { DOCK_POPOUT, EDITOR_MODE_EDIT, editorModeButton } from './helpers/editor';
import { EXPLORER_TOGGLE, openTreeItem } from './helpers/explorer';
import { SETTINGS_NAV } from './helpers/settings';
import { waitForTestHooks } from './helpers/app-ready';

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

const TAB_FOCUS_ON = /(Pressing Tab will now move focus to the next focusable element|现在按制表键会将焦点移动到下一个可聚焦元素|이제 탭 키를 누르면 포커스가 다음 포커스 가능 요소로 이동합니다)/;
const TAB_FOCUS_OFF = /(Pressing Tab will now insert the tab character|现在按制表键会插入制表符|이제 탭 키를 누르면 탭 문자가 삽입됩니다)/;

/**
 * CDP 真实按键 M(带修饰键;modifiers 位:Alt 1 / Ctrl 2 / Meta 4 / Shift 8)。mac ⇧⌥M 的 key 是「Â」并带同字符输入,
 * Playwright 的 Shift+Alt+KeyM 同样如此;这里照真实事件派发。
 */
async function pressM(cdp: CDPSession, modifiers: number, key: string, text?: string, code = 'KeyM', vk = 77): Promise<void> {
  const base = { modifiers, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp.send('Input.dispatchKeyEvent', { type: text === undefined ? 'rawKeyDown' : 'keyDown', ...base, ...(text === undefined ? {} : { text }) });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

/** 切换「Tab 移动焦点」:mac 开用 ⇧⌥M、关用 ⌃⇧M(VSCode 键位),其它平台 ⌃M。 */
async function toggleTabFocus(cdp: CDPSession, step: 'on' | 'off'): Promise<void> {
  if (process.platform !== 'darwin') await pressM(cdp, 2, 'm');
  else if (step === 'on') await pressM(cdp, 1 | 8, 'Â', 'Â');
  else await pressM(cdp, 2 | 8, 'M');
}

test('切换「Tab 移动焦点」(mac ⇧⌥M / ⌃⇧M,其它 ⌃M):开着时 Tab 移出编辑器,再切换恢复缩进;读屏播报', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeFocused({ timeout: 5_000 });
  await window.keyboard.press('ControlOrMeta+Home');
  const cdp = await window.context().newCDPSession(window);
  const alerts = window.locator('[data-live-announcer] [aria-live="assertive"]');

  await toggleTabFocus(cdp, 'on');
  await expect(alerts).toContainText(TAB_FOCUS_ON);
  await window.keyboard.press('Tab');
  await expect(cm).not.toBeFocused();
  await expect(window.locator('.cm-line').first()).toHaveText(/^export const a/);

  // 常驻:回到编辑器后 Tab 仍移出
  await cm.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press('Tab');
  await expect(cm).not.toBeFocused();

  await cm.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await toggleTabFocus(cdp, 'off');
  await expect(alerts).toContainText(TAB_FOCUS_OFF);
  await window.keyboard.press('Tab');
  await expect(cm).toBeFocused();
  await expect(window.locator('.cm-line').first()).toHaveText(/^\s+export const a/);
  await expect(cm).not.toContainText('Â');
});

test('Markdown 编辑模式代码块:切换「Tab 移动焦点」后 Tab 移出代码块', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'c.md'), '# T\n\n```js\nlet a;\n```\n');
  await openTreeItem(window, /^c\.md$/);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const content = window.locator('main .milkdown .milkdown-code-block .cm-content');
  await expect(content).toContainText('let a;', { timeout: 10_000 });
  await content.locator('.cm-line').first().click();
  await expect(content).toBeFocused();
  const cdp = await window.context().newCDPSession(window);

  await toggleTabFocus(cdp, 'on');
  await expect(window.locator('[data-live-announcer] [aria-live="assertive"]')).toContainText(TAB_FOCUS_ON);
  await window.keyboard.press('Tab');
  await expect(content).not.toBeFocused();
  await expect(content.locator('.cm-line').first()).toHaveText('let a;');
});

// 模拟 AZERTY:标着 M 的键在 US 的 ; 位置(code Semicolon),code KeyM 的键标着「,」(⇧ 为 ?)。M 按布局字符认(VSCode 同)。
test('AZERTY:⌃⇧(其它平台 ⌃)+ 标着「,」的键不切换;+ 标着 M 的键切换并播报', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeFocused({ timeout: 5_000 });
  await window.keyboard.press('ControlOrMeta+Home');
  const cdp = await window.context().newCDPSession(window);
  const alerts = window.locator('[data-live-announcer] [aria-live="assertive"]');
  const mac = process.platform === 'darwin';
  const mods = mac ? 2 | 8 : 2;

  await pressM(cdp, mods, mac ? '?' : ',', undefined, 'KeyM', 188);
  await window.waitForTimeout(300);
  await expect(alerts).not.toContainText(TAB_FOCUS_ON);
  await window.keyboard.press('Tab');
  await expect(cm).toBeFocused();
  await expect(window.locator('.cm-line').first()).toHaveText(/^\s+export const a/);
  await window.keyboard.press('Shift+Tab');

  await pressM(cdp, mods, mac ? 'M' : 'm', undefined, 'Semicolon', 77);
  await expect(alerts).toContainText(TAB_FOCUS_ON);
  await window.keyboard.press('Tab');
  await expect(cm).not.toBeFocused();
  await expect(window.locator('.cm-line').first()).toHaveText(/^export const a/);
});

test('用户把 ⌃⇧M(其它平台 ⌃M)绑给「设置」:在代码编辑器里按下打开设置,不切换「Tab 移动焦点」', async ({ window }) => {
  const mac = process.platform === 'darwin';
  await waitForTestHooks(window);
  await window.evaluate((combo) => globalThis.__continuoTest!.setHotkey('settings.toggle', combo), mac ? 'ctrl+shift+m' : 'ctrl+m');
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeFocused({ timeout: 5_000 });
  const cdp = await window.context().newCDPSession(window);

  await pressM(cdp, mac ? 2 | 8 : 2, mac ? 'M' : 'm');
  await expect(window.getByRole('navigation', { name: SETTINGS_NAV })).toBeVisible({ timeout: 10_000 });
  await expect(window.locator('[data-live-announcer] [aria-live="assertive"]')).not.toContainText(TAB_FOCUS_ON);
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
