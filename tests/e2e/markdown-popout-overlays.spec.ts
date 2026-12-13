// Markdown 编辑模式(Milkdown)在 popout 子窗里:Crepe 浮层的键盘 / 点外面关闭 / 拖放照常(第一百三十五轮审计 B1)。
// 上游把这些监听挂在主窗全局 window / document 上,编辑器组移到子窗(workbench.action.moveEditorGroupToNewWindow)后收不到
// 子窗的事件:斜杠菜单 ↓ 不移高亮、Enter 拆段(磁盘 `para\n\n/\n\n/`)、Esc 不关;语言选择器点外面不关、Tab + Enter 选语言无效;
// 表格行句柄拖放行不动、拖动预览残留。见 src/__tests__/milkdown-crepe-overlays/。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';

const PM = '.milkdown .ProseMirror';

/** 主窗打开文件进编辑模式,再把编辑器组移到新窗口,返回子窗。 */
async function openInPopout(app: ElectronApplication, window: Page, workspaceRoot: string, name: string, content: string): Promise<Page> {
  writeFileSync(path.join(workspaceRoot, name), content);
  await waitForAppReady(window);
  await waitForTestHooks(window);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(`main ${PM}`)).toBeVisible({ timeout: 10_000 });
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(2);
  const child = app.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await child.bringToFront();
  await expect(child.locator(PM)).toBeVisible({ timeout: 10_000 });
  return child;
}

/** 点在元素文字末尾(右缘内侧)再按 End。 */
async function caretAtEnd(page: Page, target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await page.keyboard.press('End');
}

test('子窗里斜杠菜单:↓ 移高亮、Esc 关闭、再次打开高亮第一项、Enter 执行高亮项(不拆段)', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const child = await openInPopout(electronApp, window, workspaceRoot, 'slash.md', 'para\n');
  await caretAtEnd(child, child.locator(`${PM} p`, { hasText: 'para' }));
  await child.keyboard.press('Enter');
  await child.keyboard.type('/');
  const menu = child.locator('.milkdown-slash-menu[data-show="true"]');
  await expect(menu).toBeVisible();
  const hovered = menu.locator('li.hover');
  await expect(hovered).toHaveAttribute('data-index', '0');
  await child.keyboard.press('ArrowDown');
  await child.keyboard.press('ArrowDown');
  await expect(hovered).toHaveAttribute('data-index', '2');
  await child.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // 再次打开:高亮回到第一项(B5);↓ 到「一级标题」后回车执行
  await child.keyboard.press('Backspace');
  await child.keyboard.type('/');
  await expect(menu).toBeVisible();
  await expect(hovered).toHaveAttribute('data-index', '0');
  await child.keyboard.press('ArrowDown');
  await child.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await child.keyboard.type('Title');
  await expect(child.locator(`${PM} h1`)).toHaveText('Title');
  await child.keyboard.press('ControlOrMeta+KeyS');
  await expect.poll(() => readFile(path.join(workspaceRoot, 'slash.md'), 'utf8')).toBe('para\n\n# Title\n');
});

test('子窗里代码块语言选择器:点外面关闭;Tab 到语言项按 Enter 改成该语言', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const child = await openInPopout(electronApp, window, workspaceRoot, 'code.md', 'intro\n\n```js\nlet a = 1;\n```\n');
  const button = child.locator('.milkdown-code-block .language-button');
  const list = child.locator('.milkdown-code-block .language-picker .list-wrapper');
  await button.click();
  await expect(list).toBeVisible();
  await child.locator(`${PM} p`, { hasText: 'intro' }).click();
  await expect(list).toHaveCount(0);
  await expect(button).toHaveAttribute('data-expanded', 'false');

  await button.click();
  await expect(list).toBeVisible();
  await expect(list.locator('input.search-input')).toBeFocused();
  // 第一项是当前语言,第二项是另一个语言
  await child.keyboard.press('Tab');
  await child.keyboard.press('Tab');
  const target = await child.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.language ?? '');
  expect(target).not.toBe('');
  expect(target.toLowerCase()).not.toBe('javascript');
  await child.keyboard.press('Enter');
  await expect(button).toContainText(target);
});

test('子窗里表格行句柄拖放:行移动,拖动预览不残留', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const child = await openInPopout(
    electronApp,
    window,
    workspaceRoot,
    'table.md',
    '| h1 | h2 |\n| --- | --- |\n| r1 | a |\n| r2 | b |\n| r3 | c |\n',
  );
  const cell = (text: string): Locator => child.locator(`${PM} td`, { hasText: new RegExp(`^${text}$`) });
  await cell('r1').hover();
  const handle = child.locator('.milkdown-table-block [data-role="row-drag-handle"][data-show="true"]');
  await expect(handle).toBeVisible();
  // Playwright 的鼠标在 Electron 里不触发 HTML5 拖放:按浏览器的顺序派发拖放事件(都在子窗文档里,冒泡到子窗 window)
  const from = (await handle.boundingBox())!;
  const to = (await cell('r3').boundingBox())!;
  const x = from.x + from.width / 2;
  const dataTransfer = await child.evaluateHandle(() => new DataTransfer());
  await handle.dispatchEvent('dragstart', { dataTransfer, clientX: x, clientY: from.y + from.height / 2 });
  await expect(child.locator('.milkdown-table-block .drag-preview[data-show="true"]')).toHaveCount(1);
  for (let i = 0; i < 5; i += 1) {
    await cell('r3').dispatchEvent('dragover', { dataTransfer, clientX: x, clientY: to.y + to.height - 2 });
    await child.waitForTimeout(40); // 上游 dragover 节流 20ms
  }
  await cell('r3').dispatchEvent('drop', { dataTransfer, clientX: x, clientY: to.y + to.height - 2 });
  await handle.dispatchEvent('dragend', { dataTransfer });
  await expect
    .poll(async () => (await child.locator(`${PM} table.children tr > :first-child`).allInnerTexts()).map((t) => t.trim()))
    .toEqual(['h1', 'r2', 'r3', 'r1']);
  await expect(child.locator('.milkdown-table-block .drag-preview[data-show="true"]')).toHaveCount(0);
});
