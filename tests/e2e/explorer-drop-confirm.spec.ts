// 资源管理器误操作防护(对齐 VSCode):
//   - 从 Finder 拖入与已有文件同名 → 先问「替换 / 取消」,取消不动原文件,替换才覆盖;无同名直接写入
//   - 树内拖动移动先确认(explorer.confirmDragAndDrop 默认开):取消不动;勾「不再询问」后移动,下次不再问
// 外部拖入:在渲染进程构造带 File 的 DataTransfer 派发 drop(真实 Finder 拖放 Playwright 驱动不了)。
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { anyLocale } from './helpers/i18n';

// 界面语言随系统(三语都认)。
const CANCEL = /^(Cancel|取消|취소)$/;
const REPLACE = /^(Replace|替换|바꾸기)$/;
const MOVE = /^(Move|移动|이동)$/;
const DONT_ASK = /(Do not ask me again|不再询问|다시 묻지 않음)/;
const IRREVERSIBLE = anyLocale('panels.explorer.overwrite_confirm.detail');

const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);

const exists = (p: string): Promise<boolean> =>
  stat(p)
    .then(() => true)
    .catch(() => false);

async function dropForeignFile(window: Page, name: string, content: string): Promise<void> {
  await window.evaluate(
    ({ name, content }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([content], name));
      const tree = document.querySelector('[role=tree]')!;
      for (const type of ['dragenter', 'dragover', 'drop']) {
        tree.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      }
    },
    { name, content },
  );
}

test('Finder 拖入同名文件:先确认;取消不覆盖,替换才覆盖;不同名直接写入', async ({
  window,
  workspaceRoot,
}) => {
  const readme = path.join(workspaceRoot, 'README.md');
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });

  await dropForeignFile(window, 'README.md', 'dropped');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toContainText(/[“「]README\.md[”」]/);
  await expect(dialog).toContainText(IRREVERSIBLE);
  await dialog.getByRole('button', { name: CANCEL }).click();
  await expect(dialog).toHaveCount(0);
  expect(await readFile(readme, 'utf8')).toBe('# Test Workspace\n');

  await dropForeignFile(window, 'README.md', 'dropped');
  await window.getByRole('alertdialog').getByRole('button', { name: REPLACE }).click();
  await expect(async () => {
    expect(await readFile(readme, 'utf8')).toBe('dropped');
  }).toPass({ timeout: 5_000 });

  await dropForeignFile(window, 'fresh.txt', 'new');
  await expect(rowOf(window, path.join(workspaceRoot, 'fresh.txt'))).toBeVisible({ timeout: 5_000 });
  await expect(window.getByRole('alertdialog')).toHaveCount(0);
});

test('树内拖动移动先确认:取消不动;勾「不再询问」后移动,之后拖动不再询问', async ({
  window,
  workspaceRoot,
}) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });

  await rowOf(window, readme).dragTo(src);
  const dialog = window.getByRole('dialog');
  await expect(dialog).toContainText(/[“「]README\.md[”」].*[“「]src[”」]/);
  await dialog.getByRole('button', { name: CANCEL }).click();
  await expect(dialog).toHaveCount(0);
  expect(await exists(readme)).toBe(true);

  await rowOf(window, readme).dragTo(src);
  await dialog.getByRole('checkbox', { name: DONT_ASK }).check();
  await dialog.getByRole('button', { name: MOVE }).click();
  await expect(async () => {
    expect(await exists(path.join(workspaceRoot, 'src', 'README.md'))).toBe(true);
  }).toPass({ timeout: 5_000 });
  expect(
    await window.evaluate(
      () =>
        (window as unknown as { __continuoTest: { getSettingValue: (id: string) => unknown } })
          .__continuoTest.getSettingValue('explorer.confirmDragAndDrop'),
    ),
  ).toBe(false);

  // 已不再询问:再拖一个文件进 src → 直接移动,无确认框
  const other = path.join(workspaceRoot, 'other.txt');
  await writeFile(other, 'x');
  await expect(rowOf(window, other)).toBeVisible({ timeout: 10_000 });
  await rowOf(window, other).dragTo(src);
  await expect(async () => {
    expect(await exists(path.join(workspaceRoot, 'src', 'other.txt'))).toBe(true);
  }).toPass({ timeout: 5_000 });
  await expect(window.getByRole('dialog')).toHaveCount(0);
});

// headless-tree 在 drop 回调之后的定时器里轮询聚焦源行(≤500ms),此前把焦点从刚弹出的确认框抢回树行:
// Enter 展开背后的目录,要 Tab 才进对话框。VSCode:对话框弹出即聚焦主按钮。
const TREE_FOCUS_WRITEBACK_MS = 700;

test('树内拖动的移动确认框:弹出即聚焦「移动」(树的焦点回写之后仍在),Enter 执行移动', async ({
  window,
  workspaceRoot,
}) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });

  await rowOf(window, readme).dragTo(src);
  const dialog = window.getByRole('dialog');
  const move = dialog.getByRole('button', { name: MOVE });
  await expect(move).toBeFocused();
  await window.waitForTimeout(TREE_FOCUS_WRITEBACK_MS);
  await expect(move).toBeFocused();
  await window.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => exists(path.join(workspaceRoot, 'src', 'README.md'))).toBe(true);
  expect(await exists(readme)).toBe(false);
});

// 第 255 轮 A1:确认框弹出后用户立刻按键(Tab),树的焦点回写晚到 → 焦点曾落到背后的树行,之后 ↓ / ⌘⌫ 叠出删除确认框、
// Enter 删掉文件。VSCode Dialog:焦点离开对话框即送回(不论用户是否已操作)。
test('树内拖动的移动确认框:弹出后立刻 Tab / ↓ / ⌘⌫ → 焦点留在对话框、不叠出删除确认框、文件不被删', async ({
  window,
  workspaceRoot,
}) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });

  await rowOf(window, readme).dragTo(src);
  const dialog = window.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await window.keyboard.press('Tab');
  await window.waitForTimeout(TREE_FOCUS_WRITEBACK_MS);
  const inDialog = () => window.evaluate(() => document.activeElement?.closest('.wm-modal-content') != null);
  expect(await inDialog()).toBe(true);
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Backspace' : 'Delete');
  await window.waitForTimeout(300);
  expect(await inDialog()).toBe(true);
  await expect(window.locator('.wm-modal-content')).toHaveCount(1);
  await expect(window.getByRole('alertdialog')).toHaveCount(0);
  await dialog.getByRole('button', { name: CANCEL }).click();
  await expect(dialog).toHaveCount(0);
  expect(await exists(readme)).toBe(true);
  expect(await exists(path.join(workspaceRoot, 'src', 'README.md'))).toBe(false);
});

// 第 256 轮 A1:「不再询问」勾选框获焦时 ← / → 曾不动(勾选框被当成可编辑元素);VSCode 的勾选框是 div,照样循环。
test('树内拖动的移动确认框:焦点在「不再询问」勾选框上 → / ← 在按钮间循环,勾选状态不变', async ({
  window,
  workspaceRoot,
}) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });

  await rowOf(window, readme).dragTo(src);
  const dialog = window.getByRole('dialog');
  const box = dialog.getByRole('checkbox', { name: DONT_ASK });
  await expect(dialog.getByRole('button', { name: MOVE })).toBeFocused();
  await window.waitForTimeout(TREE_FOCUS_WRITEBACK_MS);
  await box.focus();
  await window.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('button', { name: CANCEL })).toBeFocused();
  await window.keyboard.press('ArrowLeft');
  await expect(box).toBeFocused();
  await window.keyboard.press('ArrowLeft');
  await expect(dialog.getByRole('button', { name: MOVE })).toBeFocused();
  await expect(box).not.toBeChecked();
  await dialog.getByRole('button', { name: CANCEL }).click();
  await expect(dialog).toHaveCount(0);
  expect(await exists(readme)).toBe(true);
});

// 第 292 轮 B 组:拖放监听挂在包住标题栏与查找条的外层容器上,树内拖文件放到标题文字 / 查找框 → 按「拖到根目录空白处」移动。
// VSCode:视图标题栏只接收视图面板拖动,「拖到根」只在列表本身空白处。
test('树内拖文件到资源管理器标题栏 / 查找框:不接收、不弹框、不移动;拖到树内空白处仍问「移到根目录」', async ({
  window,
  workspaceRoot,
}) => {
  const srcDir = path.join(workspaceRoot, 'src');
  const a = path.join(srcDir, 'a.ts');
  await expect(rowOf(window, srcDir)).toBeVisible({ timeout: 10_000 });
  await rowOf(window, srcDir).click();
  await expect(rowOf(window, a)).toBeVisible({ timeout: 5_000 });
  const dialog = window.getByRole('dialog');

  // 资源管理器标题(大写);面包屑 / 标题栏也有同 title 的 span
  await rowOf(window, a).dragTo(window.locator(`span.uppercase[title="${workspaceRoot}"]`));
  await window.waitForTimeout(500);
  await expect(dialog).toHaveCount(0);
  expect(await exists(a)).toBe(true);

  await rowOf(window, a).click();
  await window.keyboard.press('ControlOrMeta+Alt+KeyF');
  const input = window.getByPlaceholder(/^(键入以搜索|键入以筛选|Type to search|Type to filter|검색할 내용 입력|필터링할 내용 입력)$/);
  await expect(input).toBeFocused({ timeout: 5_000 });
  await rowOf(window, a).dragTo(input);
  await window.waitForTimeout(500);
  await expect(dialog).toHaveCount(0);
  expect(await exists(a)).toBe(true);
  expect(await exists(path.join(workspaceRoot, 'a.ts'))).toBe(false);

  // 树内空白处(滚动容器底部)= 根:照常确认
  const scroller = window.locator('[data-explorer-file-tree]').locator('..');
  const box = (await scroller.boundingBox())!;
  await rowOf(window, a).dragTo(scroller, { targetPosition: { x: box.width / 2, y: box.height - 10 } });
  await expect(dialog).toContainText(/[“「]a\.ts[”」]/);
  await dialog.getByRole('button', { name: CANCEL }).click();
  await expect(dialog).toHaveCount(0);
  expect(await exists(a)).toBe(true);
});

// 第 345 轮 B 组:拖动移动编辑器里打开着的文件并确认后,DOM 焦点留在松手行(x2.txt)、跟随活动编辑器把树焦点 / 选中拉到移动后的
// a.ts → ↑ 从 a.ts 走、F2 改的是 a.ts。VSCode:树只有一个焦点状态,跟随后键盘从移动后的项出发 → DOM 焦点也随之到 a.ts。
test('拖动移动编辑器里打开着的文件到文件行并确认 → DOM 焦点与树焦点 / 选中都在移动后的项上,↑ 从它出发', async ({
  window,
  workspaceRoot,
}) => {
  const srcDir = path.join(workspaceRoot, 'src');
  const a = path.join(srcDir, 'a.ts');
  const moved = path.join(workspaceRoot, 'a.ts');
  for (const n of ['x1.txt', 'x2.txt', 'x3.txt']) await writeFile(path.join(workspaceRoot, n), n);
  const x2 = path.join(workspaceRoot, 'x2.txt');
  await expect(rowOf(window, x2)).toBeVisible({ timeout: 10_000 });
  await rowOf(window, srcDir).click();
  await expect(rowOf(window, a)).toBeVisible({ timeout: 5_000 });
  await rowOf(window, a).click();
  await expect(window.locator('.wm-tab-nav [role="tab"][aria-selected="true"]').first()).toContainText('a.ts', {
    timeout: 5_000,
  });

  await rowOf(window, a).dragTo(rowOf(window, x2));
  const dialog = window.getByRole('dialog');
  await dialog.getByRole('button', { name: MOVE }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rowOf(window, moved)).toHaveAttribute('aria-selected', 'true', { timeout: 5_000 });
  const state = () =>
    window.evaluate(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('[role=treeitem]')];
      return {
        active: (document.activeElement as HTMLElement | null)?.getAttribute('title') ?? null,
        treeFocus: rows.find((r) => r.tabIndex === 0)?.getAttribute('title') ?? null,
        selected: rows.filter((r) => r.getAttribute('aria-selected') === 'true').map((r) => r.getAttribute('title')),
        titles: rows.map((r) => r.getAttribute('title')),
      };
    });
  for (const wait of [300, 1_000]) {
    await window.waitForTimeout(wait);
    const s = await state();
    expect(s).toMatchObject({ active: moved, treeFocus: moved, selected: [moved] });
  }
  const { titles } = await state();
  const above = titles[titles.indexOf(moved) - 1]!;
  await window.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state()).active).toBe(above);
  expect((await state()).treeFocus).toBe(above);
});

test('Finder 拖到目录行上遇同名:询问框弹出即聚焦初始按钮(取消),树的焦点回写之后仍在对话框里', async ({
  window,
  workspaceRoot,
}) => {
  const srcDir = path.join(workspaceRoot, 'src');
  const a = path.join(srcDir, 'a.ts');
  await expect(rowOf(window, srcDir)).toBeVisible({ timeout: 10_000 });
  await window.evaluate((title) => {
    const dt = new DataTransfer();
    dt.items.add(new File(['dropped'], 'a.ts'));
    const row = document.querySelector(`[role=treeitem][title="${title}"]`)!;
    for (const type of ['dragenter', 'dragover', 'drop']) {
      row.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    }
  }, srcDir);
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toContainText(/[“「]a\.ts[”」]/);
  const cancel = dialog.getByRole('button', { name: CANCEL });
  await expect(cancel).toBeFocused();
  await window.waitForTimeout(TREE_FOCUS_WRITEBACK_MS);
  await expect(cancel).toBeFocused();
  await window.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await readFile(a, 'utf8')).toBe('export const a = 1;\n');
});
