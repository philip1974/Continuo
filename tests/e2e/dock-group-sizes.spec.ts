// 只用鼠标调整 dock 组大小(对齐 VSCode 编辑器组;BDD: src/__tests__/dock-group-sizes/):
// 双击组之间的分隔条 → 等分;双击 dock tab → 展开该组 / 再双击等分;tab 右键「最大化组 / 取消最大化组」。
// 先打开文件并 ⌘\ 拆出第二个编辑器组(左「editor」| 右「editor:N」)。真实鼠标拖动 / 双击 / 右键。
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { openTreeItem } from './helpers/explorer';
import { DOCK_POPOUT } from './helpers/editor';

const MAXIMIZE = /^(最大化组|Maximize Group|그룹 최대화)$/;
const UNMAXIMIZE = /^(取消最大化组|Unmaximize Group|그룹 최대화 해제)$/;
const editorTab = (window: Page): Locator => window.locator('[role=tab][data-panel-id="editor"]');
/** 拆分出的第二个编辑器组的 dock tab(变量名沿用「另一组」)。 */
const terminalTab = (window: Page): Locator => window.locator('[role=tab][data-panel-id^="editor:"]').first();

/** 左右两个编辑器组所在 dock 组的宽度(editor = 左组,terminal = 拆出的右组)。 */
const widths = (window: Page) =>
  window.evaluate(() => {
    const groupOf = (sel: string) => document.querySelector(sel)?.closest('.dv-groupview') as HTMLElement | null;
    const e = groupOf('[role=tab][data-panel-id="editor"]');
    const t = groupOf('[role=tab][data-panel-id^="editor:"]');
    return { editor: Math.round(e?.getBoundingClientRect().width ?? -1), terminal: Math.round(t?.getBoundingClientRect().width ?? -1) };
  });

/** 两组之间的那条竖向分隔条(位于左组右缘、可见)。 */
async function sashBetween(window: Page): Promise<Locator> {
  const index = await window.evaluate(() => {
    const e = document.querySelector('[role=tab][data-panel-id="editor"]')?.closest('.dv-groupview')?.getBoundingClientRect();
    const sashes = [...document.querySelectorAll('.dv-sash')];
    return sashes.findIndex((s) => {
      const r = s.getBoundingClientRect();
      return e !== undefined && r.width > 0 && r.height > 50 && Math.abs(r.left + r.width / 2 - e.right) < 8;
    });
  });
  expect(index).toBeGreaterThanOrEqual(0);
  return window.locator('.dv-sash').nth(index);
}

async function ready(window: Page) {
  await waitForTestHooks(window);
  await openTreeItem(window, 'README.md');
  const cm = window.locator('[data-editor-panel-root] .cm-content').first();
  await expect(cm).toBeVisible({ timeout: 15_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(editorTab(window)).toBeVisible({ timeout: 15_000 });
  await expect(terminalTab(window)).toBeVisible({ timeout: 15_000 });
}

test('拖歪分隔条后双击它 → 两组等宽', async ({ window }) => {
  await ready(window);
  const sash = await sashBetween(window);
  const box = (await sash.boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await window.mouse.down();
  for (let i = 1; i <= 8; i += 1) await window.mouse.move(box.x + box.width / 2 - 25 * i, box.y + box.height / 2);
  await window.mouse.up();
  await expect.poll(async () => { const w = await widths(window); return w.terminal - w.editor; }).toBeGreaterThan(100);

  const after = (await sash.boundingBox())!;
  await window.mouse.dblclick(after.x + after.width / 2, after.y + after.height / 2);
  await expect.poll(async () => { const w = await widths(window); return Math.abs(w.terminal - w.editor); }).toBeLessThanOrEqual(2);
});

/** 视口某点下元素的计算光标(拖动期间指针下是什么就看什么)。 */
const cursorAt = (window: Page, x: number, y: number) =>
  window.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px!, py!);
    return el ? getComputedStyle(el).cursor : null;
  }, [x, y]);

// 第 244 轮 B4:VSCode sash.css mac 竖向 col-resize(同侧栏分隔条);拖动期间全局 `* { cursor: … !important }`(sash.ts),
// dockview 拖动时视图 pointer-events:none,此前拖过极限后指针变回箭头;悬停高亮 = 侧栏分隔条 hover:bg-accent/40。
test('组之间分隔条:悬停 col-resize 与侧栏分隔条同色高亮;拖过极限仍是 col-resize,松开后恢复', async ({ window }) => {
  await ready(window);
  // 侧栏分隔条悬停色作参照(transition-colors 150ms)
  const sidebarSash = window.getByRole('separator', { name: /^(拖拽改变宽度|Drag to resize|드래그하여 너비 조절)$/ });
  await sidebarSash.hover();
  await window.waitForTimeout(400);
  const sidebarHover = await sidebarSash.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(sidebarHover).not.toBe('rgba(0, 0, 0, 0)');

  const sash = await sashBetween(window);
  const box = (await sash.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await window.mouse.move(cx, cy);
  expect(await sash.evaluate((el) => getComputedStyle(el).cursor)).toBe('col-resize');
  // dockview 悬停延迟 0.5s + 过渡 0.1s
  await expect.poll(() => sash.evaluate((el) => getComputedStyle(el).backgroundColor), { timeout: 3000 }).toBe(sidebarHover);

  await window.mouse.down();
  // 向左拖过左组最小宽度:指针早已离开分隔条,落在视图 / 侧栏上
  const farX = Math.max(5, box.x - 600);
  for (let i = 1; i <= 10; i += 1) await window.mouse.move(cx + ((farX - cx) * i) / 10, cy);
  expect(await sash.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThan(farX + 20);
  expect(await cursorAt(window, farX, cy)).toBe('col-resize');
  await window.mouse.up();
  expect(await cursorAt(window, farX, cy)).not.toBe('col-resize');
});

// 第 245 轮 A1:dockview 拖动只在 pointerup / pointercancel / contextmenu 结束,不因窗口失焦结束(VSCode sash.ts 也只在
// pointerup 移除全局光标)——此前失焦即撤光标,拖动仍在继续而指针变回箭头。
test('拖动分隔条期间窗口失焦:拖动与 col-resize 全局光标都继续,松开才撤', async ({ window }) => {
  await ready(window);
  const sash = await sashBetween(window);
  const box = (await sash.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await window.mouse.move(cx, cy);
  await window.mouse.down();
  await window.mouse.move(cx - 40, cy);
  await window.evaluate(() => globalThis.dispatchEvent(new Event('blur')));
  for (let i = 1; i <= 4; i += 1) await window.mouse.move(cx - 40 - 20 * i, cy);
  await expect.poll(() => sash.evaluate((el) => Math.round(el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2))).toBeLessThan(cx - 100);
  // 远离分隔条的一点(右组内容区)
  expect(await cursorAt(window, cx + 100, cy)).toBe('col-resize');
  await window.mouse.up();
  expect(await cursorAt(window, cx + 100, cy)).not.toBe('col-resize');
});

// 第 245 轮 A1:禁用的分隔条(两侧都在最小宽,dv-disabled)此前悬停 / 按下仍画 primary 40%(dockview 悬停规则排除的是不存在的
// .disabled 类);VSCode .monaco-sash.disabled 不高亮、光标 default。
test('禁用的分隔条(4 组 + 窄窗口):悬停 / 按下不高亮,光标 default', async ({ electronApp, window }) => {
  await ready(window);
  for (let i = 0; i < 2; i += 1) {
    await window.locator('[data-editor-panel-root] .cm-content').last().click();
    await window.keyboard.press('ControlOrMeta+Backslash');
    await expect(window.locator('.dv-groupview')).toHaveCount(3 + i, { timeout: 15_000 });
  }
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(440, 800));
  await expect.poll(() => window.evaluate(() => globalThis.innerWidth)).toBe(440);
  const disabled = window.locator('.dv-sash.dv-disabled').filter({ visible: true });
  await expect.poll(async () => {
    for (const s of await disabled.all()) {
      const b = await s.boundingBox();
      if (b && b.height > 50 && b.width > 0) return true;
    }
    return false;
  }).toBe(true);
  let sash: Locator | undefined;
  for (const s of await disabled.all()) {
    const b = await s.boundingBox();
    if (b && b.height > 50 && b.width > 0) sash = s;
  }
  const box = (await sash!.boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  expect(await sash!.evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
  // 越过 dockview 悬停延迟 0.5s + 过渡 0.1s
  await window.waitForTimeout(900);
  expect(await sash!.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await window.mouse.down();
  await window.waitForTimeout(900);
  expect(await sash!.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await window.mouse.up();
});

// 第 245 轮 A1:HC 下分隔条悬停色 = 不透明 focusBorder(VSCode sash.hoverBorder;primary 40% 叠底不足 3:1),dock 与侧栏分隔条同色。
for (const [theme, cls, rgb] of [
  ['hcDark', 'hc-black', 'rgb(243, 133, 24)'],
  ['hcLight', 'hc-light', 'rgb(0, 107, 189)'],
] as const) {
  test(`${theme}:dock 与侧栏分隔条悬停色 = 不透明 focusBorder ${rgb}`, async ({ window }) => {
    await ready(window);
    await window.evaluate((t) => globalThis.__continuoTest!.setSettingValue('general.theme', t), theme);
    await expect.poll(() => window.evaluate((c) => document.documentElement.classList.contains(c), cls)).toBe(true);
    const sidebarSash = window.getByRole('separator', { name: /^(拖拽改变宽度|Drag to resize|드래그하여 너비 조절)$/ });
    await sidebarSash.hover();
    await expect.poll(() => sidebarSash.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(rgb);
    const sash = await sashBetween(window);
    const box = (await sash.boundingBox())!;
    await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => sash.evaluate((el) => getComputedStyle(el).backgroundColor), { timeout: 3000 }).toBe(rgb);
  });
}

test('双击 dock tab → 展开该组(另一组缩到最小);再双击 → 等分', async ({ window }) => {
  await ready(window);
  const before = await widths(window);
  await terminalTab(window).dblclick();
  await expect.poll(async () => (await widths(window)).editor).toBeLessThan(before.editor - 100);
  const expanded = await widths(window);
  expect(expanded.terminal).toBeGreaterThan(expanded.editor * 3);

  await terminalTab(window).dblclick();
  await expect.poll(async () => { const w = await widths(window); return Math.abs(w.terminal - w.editor); }).toBeLessThanOrEqual(2);
});

test('tab 右键「最大化组」→ 只剩该组;再右键「取消最大化组」→ 还原', async ({ window }) => {
  await ready(window);
  await editorTab(window).click({ button: 'right' });
  await window.getByRole('menuitem', { name: MAXIMIZE }).click();
  // dockview 最大化:其它组的视图宽缩到 0(元素仍在)
  await expect.poll(async () => (await widths(window)).terminal).toBe(0);
  await expect(window.getByTestId('tab-maximize-indicator')).toBeVisible();

  await editorTab(window).click({ button: 'right' });
  await window.getByRole('menuitem', { name: UNMAXIMIZE }).click();
  await expect.poll(async () => (await widths(window)).terminal).toBeGreaterThan(100);
  await expect(window.getByTestId('tab-maximize-indicator')).toHaveCount(0);
});

// 第 126 轮:从最大化的组弹出面板到子窗 → 主窗退出最大化,子窗 tab 也不再留着「退出缩放」按钮(tab 组件随面板挪组复用,
// 此前只认事件组 === 当前组,旧组的退出事件被丢弃)。VSCode:最大化状态只属于实际最大化的组。
test('最大化组后把它弹出到子窗 → 主窗与子窗的 tab 都不再显示退出缩放按钮', async ({ electronApp, window }) => {
  await ready(window);
  await editorTab(window).click({ button: 'right' });
  await window.getByRole('menuitem', { name: MAXIMIZE }).click();
  await expect(window.getByTestId('tab-maximize-indicator')).toBeVisible();

  await editorTab(window)
    .locator('xpath=ancestor::*[contains(@class,"dv-groupview")]')
    .getByRole('button', { name: DOCK_POPOUT })
    .click();
  await expect.poll(() => electronApp.windows().length).toBeGreaterThan(1);
  const child = electronApp.windows().find((w) => w !== window)!;
  await expect(child.locator('[data-testid=popout-host]')).toBeVisible({ timeout: 10_000 });
  await expect(editorTab(child)).toBeVisible({ timeout: 10_000 });
  await expect(window.getByTestId('tab-maximize-indicator')).toHaveCount(0);
  await expect(child.getByTestId('tab-maximize-indicator')).toHaveCount(0);
});

/** dock 组(按 tab 选择器)的矩形。 */
const groupRect = (window: Page, tabSelector: string) =>
  window.evaluate((sel) => {
    const r = document.querySelector(sel)?.closest('.dv-groupview')?.getBoundingClientRect();
    return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: Math.round(r.width), height: Math.round(r.height) } : null;
  }, tabSelector);
const EDITOR_TAB = '[role=tab][data-panel-id="editor"]';
const TERMINAL_TAB = '[role=tab][data-panel-id^="terminal-"]';
const SEARCH_TAB = '[role=tab][data-panel-id="search"]';
const readmeTab = (window: Page) => window.locator('[data-editor-panel-root]').first().getByRole('tab', { name: /^README\.md/ });

/** 双击网格里沿 x / y 位于 at 附近、与 orientation 一致的可见分隔条('col' 竖向、'row' 横向)。 */
async function dblclickSashAt(window: Page, orientation: 'col' | 'row', at: number): Promise<void> {
  const point = await window.evaluate(
    ([o, pos]) => {
      for (const s of document.querySelectorAll('.dv-sash')) {
        const r = s.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const center = o === 'col' ? r.left + r.width / 2 : r.top + r.height / 2;
        const long = o === 'col' ? r.height > 50 : r.width > 50;
        if (long && Math.abs(center - (pos as number)) < 8) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      return null;
    },
    [orientation, at] as const,
  );
  expect(point).not.toBeNull();
  await window.mouse.dblclick(point!.x, point!.y);
}

// 第 300 轮 B1:VSCode 双击 tab / 最大化组只在编辑器网格里操作,单个编辑器组不动(arrangeGroups count < 2);此前单编辑器组 +
// 下方终端 370 / 370 双击 → 670 / 70,右键「最大化组」执行后终端被隐藏。
test('单编辑器组 + 下方终端:双击编辑器文件 tab 两组高度不变;右键没有「最大化组」', async ({ window }) => {
  await waitForTestHooks(window);
  await openTreeItem(window, 'README.md');
  const cm = window.locator('[data-editor-panel-root] .cm-content').first();
  await expect(cm).toBeVisible({ timeout: 15_000 });
  await cm.click();
  await window.keyboard.press('Control+Backquote');
  await expect(window.locator(TERMINAL_TAB)).toHaveCount(1, { timeout: 20_000 });
  const content = window.locator(`.dv-groupview:has(${EDITOR_TAB}) .dv-content-container`).first();
  const box = (await content.boundingBox())!;
  await window.locator(TERMINAL_TAB).dragTo(content, { targetPosition: { x: box.width / 2, y: box.height - 10 } });
  await expect.poll(async () => (await groupRect(window, TERMINAL_TAB))!.top).toBeGreaterThan((await groupRect(window, EDITOR_TAB))!.top + 100);
  const before = [(await groupRect(window, EDITOR_TAB))!.height, (await groupRect(window, TERMINAL_TAB))!.height];

  await readmeTab(window).dblclick();
  await window.waitForTimeout(300);
  expect([(await groupRect(window, EDITOR_TAB))!.height, (await groupRect(window, TERMINAL_TAB))!.height]).toEqual(before);

  await readmeTab(window).click({ button: 'right' });
  await expect(window.getByRole('menuitem').first()).toBeVisible();
  await expect(window.getByRole('menuitem', { name: MAXIMIZE })).toHaveCount(0);
  await window.keyboard.press('Escape');
  await window.waitForTimeout(200);
  expect((await groupRect(window, TERMINAL_TAB))!.height).toBe(before[1]);

  // 第 300 轮 B2:VSCode 面板首选高 = 容器高 40%(此前等分)。先把终端拖到很矮再双击分隔条
  const editorRect = (await groupRect(window, EDITOR_TAB))!;
  const x = editorRect.left + editorRect.width / 2;
  await window.mouse.move(x, editorRect.bottom);
  await window.mouse.down();
  for (let i = 1; i <= 8; i += 1) await window.mouse.move(x, editorRect.bottom + (before[1]! - 80) * (i / 8));
  await window.mouse.up();
  await expect.poll(async () => (await groupRect(window, TERMINAL_TAB))!.height).toBeLessThan(before[1]! - 60);
  const total = (await groupRect(window, EDITOR_TAB))!.height + (await groupRect(window, TERMINAL_TAB))!.height;
  await dblclickSashAt(window, 'row', (await groupRect(window, EDITOR_TAB))!.bottom);
  await expect.poll(async () => Math.abs((await groupRect(window, TERMINAL_TAB))!.height - Math.round(total * 0.4))).toBeLessThanOrEqual(3);
});

// 第 300 轮 B1 / B2:侧栏不在 VSCode 编辑器网格里 —— 双击编辑器 tab 展开 / 等分不动侧栏宽;双击侧栏与编辑器之间的分隔条恢复侧栏
// 首选宽(此前侧栏 280 + 两编辑器组再双击 → 317 / 317 / 318;侧栏 + 编辑器双击分隔条 → 476 / 476)。
test('搜索侧栏 + 两编辑器组:双击编辑器 tab 展开 / 等分侧栏宽不变;侧栏拖宽后双击其分隔条 → 回到 280', async ({ window }) => {
  await ready(window);
  await window.locator('[data-editor-panel-root] .cm-content').first().click();
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(window.locator(SEARCH_TAB)).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(async () => (await groupRect(window, SEARCH_TAB))?.width ?? -1).toBe(280);

  await readmeTab(window).dblclick();
  await expect.poll(async () => { const w = await widths(window); return w.editor - w.terminal; }).toBeGreaterThan(300);
  expect((await groupRect(window, SEARCH_TAB))!.width).toBe(280);
  await readmeTab(window).dblclick();
  await expect.poll(async () => { const w = await widths(window); return Math.abs(w.terminal - w.editor); }).toBeLessThanOrEqual(2);
  expect((await groupRect(window, SEARCH_TAB))!.width).toBe(280);

  // 侧栏右缘的分隔条拖宽 120,再双击
  const right = (await groupRect(window, SEARCH_TAB))!;
  const y = right.top + right.height / 2;
  await window.mouse.move(right.right, y);
  await window.mouse.down();
  for (let i = 1; i <= 8; i += 1) await window.mouse.move(right.right + 15 * i, y);
  await window.mouse.up();
  await expect.poll(async () => (await groupRect(window, SEARCH_TAB))!.width).toBeGreaterThan(380);
  await dblclickSashAt(window, 'col', (await groupRect(window, SEARCH_TAB))!.right);
  await expect.poll(async () => (await groupRect(window, SEARCH_TAB))!.width).toBe(280);
});

// 第 301 轮 A1:计数按含编辑器的组、展开 / 等分却只认纯编辑器组 → 另一编辑器组混放了终端 tab 时双击本组 tab 无反应。
test('另一编辑器组里混放了终端 tab:双击纯编辑器组的文件 tab → 展开;再双击 → 等分', async ({ window }) => {
  await ready(window);
  await window.locator('[data-editor-panel-root] .cm-content').first().click();
  await window.keyboard.press('Control+Backquote');
  await expect(window.locator(TERMINAL_TAB)).toHaveCount(1, { timeout: 20_000 });
  const rightContent = window.locator('.dv-groupview:has([role=tab][data-panel-id^="editor:"]) .dv-content-container').first();
  const box = (await rightContent.boundingBox())!;
  await window.locator(TERMINAL_TAB).dragTo(rightContent, { targetPosition: { x: box.width / 2, y: box.height / 2 } });
  // 终端 tab 落进右侧编辑器组(同一 dock 组),网格里仍是左右两组
  await expect.poll(async () => (await groupRect(window, TERMINAL_TAB))?.left).toBe((await groupRect(window, '[role=tab][data-panel-id^="editor:"]'))!.left);
  await expect.poll(async () => { const w = await widths(window); return Math.abs(w.terminal - w.editor); }).toBeLessThanOrEqual(2);

  await readmeTab(window).dblclick();
  await expect.poll(async () => { const w = await widths(window); return w.editor - w.terminal; }).toBeGreaterThan(300);
  await readmeTab(window).dblclick();
  await expect.poll(async () => { const w = await widths(window); return Math.abs(w.terminal - w.editor); }).toBeLessThanOrEqual(2);
});

// 第 307 轮 A1:「左编辑器 | 右列(编辑器 / 终端)」双击右组 tab 展开后,再双击 / 激活左组都停在 100 / 852 —— 等分只调全是
// 编辑器组的子节点、是否已展开跳过混排兄弟、展开不压混排兄弟,三处判定不一致。VSCode 编辑器网格 [A | C]:再双击等分、激活 A 展开 A。
test('左编辑器 | 右列(编辑器 / 下方终端):双击右组 tab 展开、再双击等分;展开后点左组 tab → 左组展开;终端高不变', async ({ window }) => {
  await ready(window);
  await window.locator('[data-editor-panel-root] .cm-content').first().click();
  await window.keyboard.press('Control+Backquote');
  await expect(window.locator(TERMINAL_TAB)).toHaveCount(1, { timeout: 20_000 });
  const rightContent = window.locator('.dv-groupview:has([role=tab][data-panel-id^="editor:"]) .dv-content-container').first();
  const box = (await rightContent.boundingBox())!;
  await window.locator(TERMINAL_TAB).dragTo(rightContent, { targetPosition: { x: box.width / 2, y: box.height - 10 } });
  const RIGHT_TAB = '[role=tab][data-panel-id^="editor:"]';
  await expect.poll(async () => (await groupRect(window, TERMINAL_TAB))!.top).toBeGreaterThan((await groupRect(window, RIGHT_TAB))!.top + 100);
  expect((await groupRect(window, TERMINAL_TAB))!.left).toBe((await groupRect(window, RIGHT_TAB))!.left);
  await expect.poll(async () => { const w = await widths(window); return Math.abs(w.terminal - w.editor); }).toBeLessThanOrEqual(2);
  const terminalHeight = (await groupRect(window, TERMINAL_TAB))!.height;

  await terminalTab(window).dblclick();
  await expect.poll(async () => { const w = await widths(window); return w.terminal - w.editor; }).toBeGreaterThan(300);
  await terminalTab(window).dblclick();
  await expect.poll(async () => { const w = await widths(window); return Math.abs(w.terminal - w.editor); }).toBeLessThanOrEqual(2);
  expect((await groupRect(window, TERMINAL_TAB))!.height).toBe(terminalHeight);

  await terminalTab(window).dblclick();
  await expect.poll(async () => { const w = await widths(window); return w.terminal - w.editor; }).toBeGreaterThan(300);
  await editorTab(window).click();
  await expect.poll(async () => { const w = await widths(window); return w.editor - w.terminal; }).toBeGreaterThan(300);
  expect((await groupRect(window, TERMINAL_TAB))!.height).toBe(terminalHeight);
});

// 第 301 轮 A1:双击分隔条恢复侧栏首选宽时差值只给分隔条另一侧的编辑器(VSCode 编辑器部件 LayoutPriority.High 吸收),
// 同排不相邻的终端宽不变(此前 dockview resizeView 把差值给该排最后一个组:[400, 500, 300] → [280, 500, 420])。
test('搜索侧栏 | 编辑器 | 终端 横排:侧栏拖宽后双击其分隔条 → 侧栏 280,编辑器吸收差值,终端宽不变', async ({ window }) => {
  await waitForTestHooks(window);
  await openTreeItem(window, 'README.md');
  const cm = window.locator('[data-editor-panel-root] .cm-content').first();
  await expect(cm).toBeVisible({ timeout: 15_000 });
  await cm.click();
  await window.keyboard.press('Control+Backquote');
  await expect(window.locator(TERMINAL_TAB)).toHaveCount(1, { timeout: 20_000 });
  const content = window.locator(`.dv-groupview:has(${EDITOR_TAB}) .dv-content-container`).first();
  const box = (await content.boundingBox())!;
  await window.locator(TERMINAL_TAB).dragTo(content, { targetPosition: { x: box.width - 10, y: box.height / 2 } });
  await expect.poll(async () => (await groupRect(window, TERMINAL_TAB))!.left).toBeGreaterThan((await groupRect(window, EDITOR_TAB))!.left + 100);
  await cm.click();
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(window.locator(SEARCH_TAB)).toHaveCount(1, { timeout: 10_000 });
  await expect.poll(async () => (await groupRect(window, SEARCH_TAB))?.width ?? -1).toBe(280);

  const right = (await groupRect(window, SEARCH_TAB))!;
  const y = right.top + right.height / 2;
  await window.mouse.move(right.right, y);
  await window.mouse.down();
  for (let i = 1; i <= 8; i += 1) await window.mouse.move(right.right + 15 * i, y);
  await window.mouse.up();
  await expect.poll(async () => (await groupRect(window, SEARCH_TAB))!.width).toBeGreaterThan(380);
  const terminalWidth = (await groupRect(window, TERMINAL_TAB))!.width;
  const editorWidth = (await groupRect(window, EDITOR_TAB))!.width;
  const searchWidth = (await groupRect(window, SEARCH_TAB))!.width;

  await dblclickSashAt(window, 'col', (await groupRect(window, SEARCH_TAB))!.right);
  await expect.poll(async () => (await groupRect(window, SEARCH_TAB))!.width).toBe(280);
  expect((await groupRect(window, TERMINAL_TAB))!.width).toBe(terminalWidth);
  expect((await groupRect(window, EDITOR_TAB))!.width).toBe(editorWidth + searchWidth - 280);
});

test('双击编辑器文件 tab(常驻)→ 展开该编辑器组;再双击 → 等分', async ({ window }) => {
  await ready(window);
  const fileTab = window.locator('[data-editor-panel-root]').first().getByRole('tab', { name: /^README\.md/ });
  await fileTab.dblclick();
  await expect.poll(async () => { const w = await widths(window); return w.editor - w.terminal; }).toBeGreaterThan(300);
  await fileTab.dblclick();
  await expect.poll(async () => { const w = await widths(window); return Math.abs(w.terminal - w.editor); }).toBeLessThanOrEqual(2);
});
