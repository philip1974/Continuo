// 拖拽 sidebar 4px 拖拽条改变宽度.
// useColumnResize 在 pointerdown 时注册 document pointermove/pointerup/pointercancel,Playwright
// 真实鼠标与 CDP 触摸都产生 pointer 事件 → 宽度跟随。
import { test, expect } from './fixtures/with-workspace';
import { dragSidebarResize, sidebarResizeHandle, touchDragSidebarResize } from './helpers/explorer';

test('拖拽 4px 拖拽条向右 → sidebar width 增大 + StatusBar 视觉无变(纯 store)', async ({
  window,
}) => {
  const sidebar = window.locator('aside').nth(1);
  await expect(sidebar).toBeVisible();
  // 初始 width 280
  const initial = await sidebar.evaluate((el: HTMLElement) => el.style.width);
  expect(initial).toBe('280px');
  await window.evaluate(() => {
    (globalThis as { __focusedBefore?: Element | null }).__focusedBefore = document.activeElement;
  });

  // 拖到右侧 60px(280 + 60 = 340)
  await dragSidebarResize(window, 60);

  // 等 react render
  await expect
    .poll(async () => sidebar.evaluate((el: HTMLElement) => el.style.width))
    .toBe('340px');
  // 鼠标拖动不把焦点抢到分隔条上
  expect(
    await window.evaluate(
      () => document.activeElement === (globalThis as { __focusedBefore?: Element | null }).__focusedBefore,
    ),
  ).toBe(true);
});

// 第 252 轮:多键按住时松开其中一个不派发 pointerup → 左键拖动中按右键、松开左键后移动仍在改宽(VSCode sash 任意 mouseup 即结束)。
test('左键拖动中按下右键、松开左键 → 拖动结束,之后移动宽度不变', async ({ window }) => {
  const sidebar = window.locator('aside').nth(1);
  await expect(sidebar).toBeVisible();
  expect(await sidebar.evaluate((el: HTMLElement) => el.style.width)).toBe('280px');
  const box = await sidebarResizeHandle(window).boundingBox();
  if (!box) throw new Error('sidebar resize handle box null');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await window.mouse.move(x, y);
  await window.mouse.down();
  await window.mouse.move(x + 40, y, { steps: 4 });
  await expect.poll(async () => sidebar.evaluate((el: HTMLElement) => el.style.width)).toBe('320px');
  await window.mouse.down({ button: 'right' });
  await window.mouse.up();
  await window.mouse.move(x + 100, y, { steps: 4 });
  await window.mouse.up({ button: 'right' });
  await window.keyboard.press('Escape');
  expect(await sidebar.evaluate((el: HTMLElement) => el.style.width)).toBe('320px');
  // 全局拖动光标已移除
  expect(
    await window.evaluate(() => [...document.querySelectorAll('style')].some((s) => /cursor:\s*col-resize\s*!important/.test(s.textContent ?? ''))),
  ).toBe(false);
});

// 第 251 轮:分隔条此前只听 mousedown / mousemove,触摸拖动没有兼容 mousemove → 宽度不变(dock 分隔条触摸正常)。
test('触摸按住分隔条向右拖 60px → sidebar width 280 → 340', async ({ window }) => {
  const sidebar = window.locator('aside').nth(1);
  await expect(sidebar).toBeVisible();
  expect(await sidebar.evaluate((el: HTMLElement) => el.style.width)).toBe('280px');

  await touchDragSidebarResize(window, 60);

  await expect
    .poll(async () => sidebar.evaluate((el: HTMLElement) => el.style.width))
    .toBe('340px');
  // 松手后全局拖动光标已移除
  expect(
    await window.evaluate(() => [...document.querySelectorAll('style')].some((s) => /cursor:\s*col-resize\s*!important/.test(s.textContent ?? ''))),
  ).toBe(false);
});
