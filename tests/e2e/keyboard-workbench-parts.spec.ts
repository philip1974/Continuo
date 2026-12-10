// 纯键盘在工作台区域间移动(VSCode 对齐):F6 循环经过活动栏;状态栏 roving + ←/→ / Home / End / Esc;空编辑器组键盘获焦有可见
// 描边;⌘0 聚焦侧栏(不再重置缩放)、⌘1 回编辑器;命令面板「聚焦通知」→ 通知里 Esc 还回焦点(两条通知间 ↑ 后同样);
// 窄窗口下状态栏停靠点 / 方向键跳过容器查询隐藏的项;鼠标点 ✕ 关最后一个 tab 不画键盘描边、⌘W 画。
// BDD: src/__tests__/keyboard-focus-parity/、src/__tests__/unified-toast-notification/
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { commandPaletteInput, openCommandPalette } from './helpers/palette';
import { DOCK_POPOUT, EDITOR_MODE_PREVIEW, editorModeButton, openWorkspaceFile } from './helpers/editor';

/** 测焦点:关掉 Playwright 的焦点模拟,按真实窗口焦点走。 */
async function realFocus(window: Page): Promise<void> {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

/** 状态栏项:按钮与无动作的 role=button 文字项(工作区名 / 文件名 / 统计等,同 VSCode 都在 roving 里)。 */
const STATUS_ITEM = 'button, [role="button"]';

const inPart = (window: Page, part: string) =>
  window.evaluate((p) => Boolean(document.activeElement?.closest(`[data-workbench-part="${p}"]`)), part);

/** Quick Open(⌘P)打开 a.ts,编辑器获焦。 */
async function openATs(window: Page): Promise<void> {
  await expect(window.locator('[data-workbench-part="sidebar"] [role="treeitem"]').first()).toBeVisible({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+KeyP');
  await window.keyboard.type('a.ts');
  await expect(window.getByRole('option').filter({ hasText: 'a.ts' }).first()).toBeVisible({ timeout: 5_000 });
  await window.keyboard.press('Enter');
  const cm = window.locator('.cm-content');
  await expect(cm).toContainText('export const a', { timeout: 10_000 });
  await expect(cm).toBeActiveElement({ timeout: 5_000 });
}

test('F6 / ⇧F6:编辑器 → 状态栏 → 活动栏 → 侧栏 → 编辑器(VSCode findVisibleNeighbour 顺序)', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  const cm = window.locator('.cm-content');
  for (const part of ['statusbar', 'activitybar', 'sidebar']) {
    await window.keyboard.press('F6');
    await expect.poll(() => inPart(window, part)).toBe(true);
  }
  await window.keyboard.press('F6');
  await expect(cm).toBeActiveElement();
  for (const part of ['sidebar', 'activitybar', 'statusbar']) {
    await window.keyboard.press('Shift+F6');
    await expect.poll(() => inPart(window, part)).toBe(true);
  }
  await window.keyboard.press('Shift+F6');
  await expect(cm).toBeActiveElement();
});

// 预览组里 Crepe 链接浮层(display:none)的输入框排在预览区之前:此前 F6 回编辑区聚焦它无效,焦点停在 body。
test('F6 回到活动 tab 是 Markdown 预览的编辑区 → 焦点在预览区', async ({ window }) => {
  await realFocus(window);
  await openWorkspaceFile(window, ['README.md']);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  const preview = window.locator('.ProseMirror[aria-readonly="true"]');
  await expect(preview).toContainText('Test Workspace', { timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+Digit0'); // 焦点进侧栏
  await expect.poll(() => inPart(window, 'sidebar')).toBe(true);
  await window.keyboard.press('F6');
  await expect(preview).toBeFocused();
});

test('活动栏:一个 Tab 停靠点,↓ / ↑ 在图标间移动', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  await window.keyboard.press('F6');
  await window.keyboard.press('F6');
  await expect.poll(() => inPart(window, 'activitybar')).toBe(true);
  const bar = window.locator('[data-workbench-part="activitybar"]');
  const index = () =>
    bar.evaluate((el) => [...el.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement));
  expect(await index()).toBe(0);
  await window.keyboard.press('ArrowDown');
  expect(await index()).toBe(1);
  await window.keyboard.press('ArrowUp');
  expect(await index()).toBe(0);
  expect(await bar.locator('button[tabindex="0"]').count()).toBe(1);
});

test('状态栏:←/→ / Home / End 在项间移动(循环),整栏一个 Tab 停靠点,Esc 回编辑器', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  const footer = window.locator('footer[data-workbench-part="statusbar"]');
  const index = () =>
    footer.evaluate((el, sel) => [...el.querySelectorAll<HTMLElement>(sel)].indexOf(document.activeElement as HTMLElement), STATUS_ITEM);
  const count = await footer.locator(STATUS_ITEM).count();
  expect(count).toBeGreaterThan(1);
  await window.keyboard.press('F6');
  await expect.poll(() => inPart(window, 'statusbar')).toBe(true);
  expect(await index()).toBe(0);
  await window.keyboard.press('ArrowRight');
  expect(await index()).toBe(1);
  await window.keyboard.press('ArrowLeft');
  expect(await index()).toBe(0);
  await window.keyboard.press('ArrowLeft');
  expect(await index()).toBe(count - 1);
  await window.keyboard.press('Home');
  expect(await index()).toBe(0);
  await window.keyboard.press('End');
  expect(await index()).toBe(count - 1);
  expect(await footer.locator('[tabindex="0"]').count()).toBe(1);
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-content')).toBeActiveElement();
});

test('空编辑器组键盘获焦:focus-ring 内描边可见(截图)', async ({ window }, testInfo) => {
  await realFocus(window);
  const root = window.locator('[data-editor-panel-root]');
  await expect(root).toBeVisible({ timeout: 10_000 });
  await expect(window.locator('[data-workbench-part="sidebar"] [role="treeitem"]').first()).toBeVisible({ timeout: 10_000 });
  // 键盘进侧栏(⌘0)再 F6 回编辑区:焦点落到空编辑器组的面板根
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar')).toBe(true);
  await window.keyboard.press('F6');
  await expect
    .poll(() => window.evaluate(() => document.activeElement?.hasAttribute('data-editor-panel-root') ?? false))
    .toBe(true);
  const style = await root.evaluate((el) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--md-focus-ring)';
    document.body.appendChild(probe);
    const ring = getComputedStyle(probe).color;
    probe.remove();
    const s = getComputedStyle(el);
    return { visible: el.matches(':focus-visible'), outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, offset: s.outlineOffset, ring };
  });
  expect(style.visible).toBe(true);
  expect(style.outline).toBe(`solid 1px ${style.ring}`);
  expect(style.offset).toBe('-1px');
  const shot = testInfo.outputPath('empty-group-focus.png');
  await root.screenshot({ path: shot });
  await testInfo.attach('empty-group-focus.png', { path: shot, contentType: 'image/png' });
});

test('⌘0 聚焦侧栏(隐藏时先显示)、⌘1 回编辑器;缩放后 ⌘0 不再重置缩放', async ({ window, electronApp }) => {
  await realFocus(window);
  await openATs(window);
  const cm = window.locator('.cm-content');
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar')).toBe(true);
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeActiveElement();

  // ⌘B 收起侧栏(焦点留在编辑器)→ ⌘0 先显示再聚焦
  await window.keyboard.press('ControlOrMeta+KeyB');
  await expect(window.locator('[data-workbench-part="sidebar"]:not([hidden])')).toHaveCount(0);
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar'), { timeout: 5_000 }).toBe(true);
  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect(cm).toBeActiveElement();

  const zoom = () => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getZoomLevel());
  await window.keyboard.press('ControlOrMeta+Equal');
  await expect.poll(zoom).toBe(1);
  await window.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar')).toBe(true);
  // 稍等一拍:若 ⌘0 仍重置缩放,级别会回到 0
  await window.waitForTimeout(300);
  expect(await zoom()).toBe(1);
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.zoomReset'));
  await expect.poll(zoom).toBe(0);
});

// 第 330 轮 B3:popout 子窗里 ⌘0 也分发(激活主窗再聚焦侧栏,同 ⇧⌘E;VSCode 辅助窗口同)。此前子窗按 ⌘0 无反应。
test('子窗里 ⌘0 → 主窗侧栏获焦(文件树当前项)', async ({ window, electronApp }) => {
  await openATs(window);
  const childOpened = electronApp.waitForEvent('window', { timeout: 10_000 });
  await window.getByRole('button', { name: DOCK_POPOUT }).first().click();
  const child = await childOpened;
  const childCm = child.locator('.cm-content');
  await expect(childCm).toContainText('export const a', { timeout: 10_000 });
  await childCm.click();
  expect(await inPart(window, 'sidebar')).toBe(false);
  await child.keyboard.press('ControlOrMeta+Digit0');
  await expect.poll(() => inPart(window, 'sidebar')).toBe(true);
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
});

test('命令面板「聚焦通知」→ 焦点进最新通知;Esc 还回编辑器', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  // TS 文件没有格式化程序 → 一条 info 通知(键盘 ⇧⌥F 同一命令)
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('editor.action.formatDocument'));
  const toast = window.locator('.toast-viewport > .toast');
  await expect(toast).toHaveCount(1, { timeout: 5_000 });
  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Focus Notification');
  await expect(window.getByRole('option').filter({ hasText: /(Focus Notification Toast|聚焦通知提示|알림 토스트에 포커스)/ })).toHaveCount(1);
  await window.keyboard.press('Enter');
  await expect.poll(() => toast.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-content')).toBeActiveElement();
  await expect(toast).toHaveCount(1);
});

test('两条通知:↓ 移到另一条后 Esc 仍回编辑器(不回上一条通知)', async ({ window }) => {
  await realFocus(window);
  // TS / Markdown 没有格式化程序 → 两条内容不同的 info 通知
  await openATs(window);
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('editor.action.formatDocument'));
  await window.keyboard.press('ControlOrMeta+KeyP');
  await window.keyboard.type('README.md');
  await expect(window.getByRole('option').filter({ hasText: 'README.md' }).first()).toBeVisible({ timeout: 5_000 });
  await window.keyboard.press('Enter');
  await expect(window.locator('[data-editor-panel-root] [role="tab"]')).toHaveCount(2, { timeout: 10_000 });
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('editor.action.formatDocument'));
  const toasts = window.locator('.toast-viewport > .toast');
  await expect(toasts).toHaveCount(2, { timeout: 5_000 });
  await openATs(window);
  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Focus Notification');
  await expect(window.getByRole('option').filter({ hasText: /(Focus Notification Toast|聚焦通知提示|알림 토스트에 포커스)/ })).toHaveCount(1);
  await window.keyboard.press('Enter');
  const focusedToast = () =>
    window.evaluate(() => [...document.querySelectorAll('.toast-viewport > .toast')].findIndex((t) => t.contains(document.activeElement)));
  // 最新通知在最上(VSCode insertBefore(firstToast)),聚焦落在它;↓ 移到较旧的那条
  await expect.poll(focusedToast).toBe(0);
  await window.keyboard.press('ArrowDown');
  await expect.poll(focusedToast).toBe(1);
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-content')).toBeActiveElement();
  await expect(toasts).toHaveCount(2);
});

test('窄窗口(460px):停靠点所在项被容器查询隐藏后 F6 仍进状态栏落在可见项上,→ / End 只在可见项间移动', async ({ window, electronApp }) => {
  await realFocus(window);
  await openATs(window);
  const footer = window.locator('footer[data-workbench-part="statusbar"]');
  const state = () =>
    footer.evaluate((el, sel) => {
      const visible = [...el.querySelectorAll<HTMLElement>(sel)].filter((b) => b.checkVisibility());
      return {
        index: visible.indexOf(document.activeElement as HTMLElement),
        count: visible.length,
        stops: [...el.querySelectorAll('[tabindex="0"]')].length,
      };
    }, STATUS_ITEM);
  // 宽窗口:停靠点移到编码项(窄窗口下会被隐藏),Esc 回编辑器
  const encoding = await footer.evaluate(
    (el, sel) =>
      [...el.querySelectorAll<HTMLElement>(sel)].filter((b) => b.checkVisibility()).findIndex((b) => b.hasAttribute('data-statusbar-encoding')),
    STATUS_ITEM,
  );
  expect(encoding).toBeGreaterThan(0);
  await window.keyboard.press('F6');
  await expect.poll(() => inPart(window, 'statusbar')).toBe(true);
  for (let i = 0; i < encoding; i += 1) await window.keyboard.press('ArrowRight');
  await expect(footer.locator('[data-statusbar-encoding]')).toBeActiveElement();
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-content')).toBeActiveElement();

  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(460, 700));
  await expect.poll(() => window.evaluate(() => innerWidth)).toBeLessThanOrEqual(460);
  await expect.poll(() => footer.locator('[data-statusbar-encoding]').evaluate((b) => b.checkVisibility())).toBe(false);
  await window.keyboard.press('F6');
  await expect.poll(() => inPart(window, 'statusbar')).toBe(true);
  const start = await state();
  expect(start.index).toBeGreaterThanOrEqual(0);
  expect(start.stops).toBe(1);
  // → 走遍可见项回到起点,每一步都在可见项上
  const seen: number[] = [];
  for (let i = 0; i < start.count; i += 1) {
    await window.keyboard.press('ArrowRight');
    seen.push((await state()).index);
  }
  expect(seen).toEqual(Array.from({ length: start.count }, (_, i) => (start.index + i + 1) % start.count));
  await window.keyboard.press('Home');
  expect((await state()).index).toBe(0);
  await window.keyboard.press('End');
  expect((await state()).index).toBe(start.count - 1);
});

/** 焦点在设置页里(设置 dock tab 是其组的活动 tab、焦点在该组内容里),编辑器正文不可见。 */
const focusInSettings = (window: Page) =>
  window.evaluate(() => {
    const group = document.activeElement?.closest('.dv-groupview');
    const tab = group?.querySelector('.dv-tab.dv-active-tab')?.textContent?.trim() ?? '';
    return /^(设置|Settings|설정)/.test(tab) && document.activeElement?.closest('.dv-content-container') != null;
  });

// 第 271 轮 B1:VSCode focusFirstEditorGroup → group.focus()(聚焦组的活动编辑器 = 设置页)、toggleTerminal 隐藏后回活动编辑器;
// 此前直接激活编辑器组面板,把设置页压到后面
test('编辑器组被设置页挡住:⌘1 与 ⌃` 从终端返回后设置页仍在前并获焦', async ({ window }) => {
  test.setTimeout(90_000);
  await realFocus(window);
  await openATs(window);
  const cm = window.locator('.cm-content');
  await window.keyboard.press('ControlOrMeta+Comma');
  await expect(cm).toBeHidden({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+Digit1');
  await expect.poll(() => focusInSettings(window)).toBe(true);
  await expect(cm).toBeHidden();

  await window.keyboard.press('Control+Backquote');
  await expect.poll(() => window.evaluate(() => document.activeElement?.closest('.xterm') != null), { timeout: 20_000 }).toBe(true);
  await window.keyboard.press('Control+Backquote');
  await expect.poll(() => focusInSettings(window)).toBe(true);
  await expect(cm).toBeHidden();
});

// 第 271 轮 B4:⌘W 关掉唯一的空编辑器组 → 焦点落到主窗空态(F6 落点同),此前停在 body、随后按键无处可去
test('⌘W 关掉最后一个空编辑器组 → 焦点在主窗空态', async ({ window }) => {
  await realFocus(window);
  await openATs(window);
  await window.keyboard.press('ControlOrMeta+KeyW');
  await expect(window.locator('[data-editor-panel-root]')).toBeFocused();
  await window.keyboard.press('ControlOrMeta+KeyW');
  await expect(window.locator('[data-dock-empty]')).toBeFocused({ timeout: 5_000 });
  await window.waitForTimeout(300); // 不随后被冲掉
  await expect(window.locator('[data-dock-empty]')).toBeFocused();
});

test('关掉最后一个文件 tab:鼠标点 ✕ 后空组不画键盘描边;⌘W 后画', async ({ window }) => {
  await realFocus(window);
  const root = window.locator('[data-editor-panel-root]');
  const ring = () =>
    root.evaluate((el) => ({
      focused: document.activeElement === el,
      outline: getComputedStyle(el).outlineStyle,
    }));
  await openATs(window);
  const close = window.locator('[data-editor-panel-root] [role="tab"] .wm-tab-nav-item__close').first();
  await close.hover();
  await window.mouse.down();
  await window.mouse.up();
  await expect.poll(ring).toEqual({ focused: true, outline: 'none' });
  // 获焦后按键(焦点不动)也不让描边冒出来
  await window.keyboard.press('Shift');
  expect(await ring()).toEqual({ focused: true, outline: 'none' });
  await openATs(window);
  await window.keyboard.press('ControlOrMeta+KeyW');
  await expect.poll(ring).toEqual({ focused: true, outline: 'solid' });
});
