// 拖拽超过 max(500)→ width clamp 到 500.
import { test, expect } from './fixtures/with-workspace';
import { dragSidebarResize } from './helpers/explorer';

test('拖到 +500px → width clamp 到 500', async ({ window }) => {
  const sidebar = window.locator('aside').nth(1);
  await expect(sidebar).toBeVisible();
  expect(await sidebar.evaluate((el: HTMLElement) => el.style.width)).toBe('280px');

  // 拖右 500px(280+500=780,远超 max=500 → clamp 到 500)
  await dragSidebarResize(window, 500);

  await expect
    .poll(async () => sidebar.evaluate((el: HTMLElement) => el.style.width))
    .toBe('500px');
});

// 第 244 轮 B4:拖动期间全局强制 col-resize(VSCode sash.ts `* { cursor: … !important }`)。此前只设 body cursor,
// 拖过最小宽度、指针经过自带光标的元素(活动栏按钮等)时被它们覆盖;松开后恢复。
test('真实鼠标拖过最小宽度到活动栏按钮上:拖动期间仍是 col-resize,松开后恢复', async ({ window }) => {
  const handle = window.getByRole('separator', { name: /^(拖拽改变宽度|Drag to resize|드래그하여 너비 조절)$/ });
  await expect(handle).toBeVisible();
  const box = (await handle.boundingBox())!;
  const target = (await window.locator('aside').first().getByRole('button').first().boundingBox())!;
  const tx = target.x + target.width / 2;
  const ty = target.y + target.height / 2;
  const cursorAt = () =>
    window.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x!, y!);
      return el ? getComputedStyle(el).cursor : null;
    }, [tx, ty]);
  const own = await cursorAt();
  expect(own).not.toBe('col-resize');

  await window.mouse.move(box.x + box.width / 2, ty);
  await window.mouse.down();
  for (let i = 1; i <= 10; i += 1) await window.mouse.move(box.x + box.width / 2 + ((tx - box.x) * i) / 10, ty);
  expect(await cursorAt()).toBe('col-resize');
  await window.mouse.up();
  expect(await cursorAt()).toBe(own);
});

test('拖到 -200px → width clamp 到 200(min)', async ({ window }) => {
  const sidebar = window.locator('aside').nth(1);
  // 拖左 200px(280-200=80 < min 200,clamp 到 200)
  await dragSidebarResize(window, -200);

  await expect
    .poll(async () => sidebar.evaluate((el: HTMLElement) => el.style.width))
    .toBe('200px');
});
