// 从资源管理器树拖到编辑器 / 终端(对齐 VSCode;BDD: src/__tests__/explorer-drag-out/):
// 拖到编辑器组 → 在该组常驻打开(多选打开多个);拖到组的右边缘 → 拆出新组打开;拖到终端 → 插入转义后的路径,不回车。
// 真实鼠标拖动(Playwright dragTo 截获 HTML5 拖放并带上 dragstart 写入的数据)。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import {
  EDITOR_MODE_EDIT,
  EDITOR_MODE_SOURCE,
  EDITOR_TABS,
  EDITOR_UNSAVED_CHANGES_SELECTOR,
  FLOATING_EDITOR_LAYOUT,
  TERMINAL_INPUT,
  TERMINAL_PANEL_TAB,
  editorModeButton,
  floatEditorOverTerminal,
} from './helpers/editor';
import { expandTreeItem, openTreeItem } from './helpers/explorer';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);
const groups = (window: Page) => window.locator('[data-editor-panel-root]');
const tabNames = (window: Page, i: number) =>
  groups(window)
    .nth(i)
    .getByRole('tablist', { name: EDITOR_TABS })
    .getByRole('tab')
    .evaluateAll((els) =>
      els.map((el) => `${(el.getAttribute('title') ?? '').replace(/ ?[(（](?:preview|预览|미리보기)[)）]$/, '').split(/[\\/]/).pop()}${el.querySelector('[data-preview]') ? ' (preview)' : ''}`),
    );
const activeTabName = (window: Page, i: number) =>
  groups(window)
    .nth(i)
    .getByRole('tablist', { name: EDITOR_TABS })
    .getByRole('tab', { selected: true })
    .getAttribute('title')
    .then((t) => t?.replace(/ ?[(（](?:preview|预览|미리보기)[)）]$/, '').split(/[\\/]/).pop());

test.beforeEach(async ({ window }) => {
  // 不让失焦窗口被当成有焦点(编辑器获焦断言要看真实焦点)
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
});

test('拖到编辑器组 → 常驻打开(多选打开多个,第一个激活);拖到右边缘 → 拆出新组;文件夹不打开', async ({
  window,
  workspaceRoot,
}) => {
  const readme = path.join(workspaceRoot, 'README.md');
  const a = path.join(workspaceRoot, 'src/a.ts');
  const b = path.join(workspaceRoot, 'src/b.ts');
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });
  await openTreeItem(window, 'README.md');
  await expect.poll(() => tabNames(window, 0)).toEqual(['README.md']);
  await expandTreeItem(window, 'src');
  await expect(rowOf(window, a)).toBeVisible();

  // 单个文件拖到内容区中央 → 在该组常驻打开并激活、获焦
  const content = groups(window).nth(0);
  await rowOf(window, a).dragTo(content);
  await expect.poll(() => tabNames(window, 0)).toEqual(['README.md', 'a.ts']);
  await expect.poll(() => activeTabName(window, 0)).toBe('a.ts');
  await expect
    .poll(() => window.evaluate(() => !!document.activeElement?.closest('[data-editor-panel-root]')))
    .toBe(true);

  // 多选(⌘ 单击加选 README + b.ts)拖到组内 tab 栏空白处(落点 = 末尾)→ 都在该组按顺序排到末尾(已开的 README 移过去,
  // VSCode openEditors index),第一个(README)激活;tab 栏不当顶部边缘拆分
  await rowOf(window, readme).click();
  await rowOf(window, b).click({ modifiers: [MOD] });
  const tablist = groups(window).nth(0).getByRole('tablist', { name: EDITOR_TABS });
  const listBox = (await tablist.boundingBox())!;
  await rowOf(window, b).dragTo(tablist, { targetPosition: { x: listBox.width - 10, y: listBox.height / 2 } });
  await expect.poll(() => tabNames(window, 0)).toEqual(['a.ts', 'README.md', 'b.ts']);
  await expect.poll(() => activeTabName(window, 0)).toBe('README.md');
  await expect(groups(window)).toHaveCount(1);

  // 单击预览打开的文件再拖进来 → 转常驻
  writeFileSync(path.join(workspaceRoot, 'c.ts'), 'export const c = 3;\n');
  const c = path.join(workspaceRoot, 'c.ts');
  await expect(rowOf(window, c)).toBeVisible({ timeout: 10_000 });
  await rowOf(window, c).click();
  await expect.poll(() => tabNames(window, 0)).toEqual(['a.ts', 'README.md', 'b.ts', 'c.ts (preview)']);
  await expect(
    groups(window).nth(0).getByRole('tab', { name: /^c\.ts(, preview|，预览|, 미리보기)$/ }),
  ).toHaveCount(1);
  await rowOf(window, c).dragTo(content);
  await expect.poll(() => tabNames(window, 0)).toEqual(['a.ts', 'README.md', 'b.ts', 'c.ts']);

  // 文件夹拖进来 → 什么都不打开
  await rowOf(window, path.join(workspaceRoot, 'src')).dragTo(content);
  await window.waitForTimeout(300);
  await expect.poll(() => tabNames(window, 0)).toEqual(['a.ts', 'README.md', 'b.ts', 'c.ts']);
  await expect(groups(window)).toHaveCount(1);

  // 拖到内容区右边缘 → 右侧拆出新组,在其中打开
  const box = (await content.boundingBox())!;
  await rowOf(window, a).dragTo(content, { targetPosition: { x: box.width - 8, y: box.height / 2 } });
  await expect(groups(window)).toHaveCount(2);
  await expect.poll(() => tabNames(window, 1)).toEqual(['a.ts']);
  const [left, right] = await Promise.all([groups(window).nth(0).boundingBox(), groups(window).nth(1).boundingBox()]);
  expect(right!.x).toBeGreaterThan(left!.x);
  await expect.poll(() => tabNames(window, 0)).toEqual(['a.ts', 'README.md', 'b.ts', 'c.ts']);
});

// 第 163 轮:拖到 tab 栏不看落点,一律默认位置打开。VSCode multiEditorTabsControl onDrop:落在 tab 左半 = 它前面,右半 = 它后面;
// 新文件插入该位置,已打开的移到该位置。
test('拖到 tab 上 → 按落点插入;已打开的移到落点', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'c.ts'), 'export const c = 3;\n');
  const c = path.join(workspaceRoot, 'c.ts');
  const b = path.join(workspaceRoot, 'src/b.ts');
  await expect(rowOf(window, c)).toBeVisible({ timeout: 10_000 });
  await openTreeItem(window, 'README.md');
  await expandTreeItem(window, 'src');
  for (const name of ['a.ts', 'b.ts']) await rowOf(window, path.join(workspaceRoot, 'src', name)).dblclick();
  await expect.poll(() => tabNames(window, 0)).toEqual(['README.md', 'a.ts', 'b.ts']);
  const tab = (name: RegExp) => groups(window).nth(0).getByRole('tab', { name });
  const leftHalf = async (name: RegExp) => ({ x: 6, y: (await tab(name).boundingBox())!.height / 2 });
  const rightHalf = async (name: RegExp) => {
    const box = (await tab(name).boundingBox())!;
    return { x: box.width - 6, y: box.height / 2 };
  };

  await rowOf(window, c).dragTo(tab(/^README\.md/), { targetPosition: await leftHalf(/^README\.md/) });
  await expect.poll(() => tabNames(window, 0)).toEqual(['c.ts', 'README.md', 'a.ts', 'b.ts']);
  await expect.poll(() => activeTabName(window, 0)).toBe('c.ts');

  await rowOf(window, b).dragTo(tab(/^c\.ts/), { targetPosition: await leftHalf(/^c\.ts/) });
  await expect.poll(() => tabNames(window, 0)).toEqual(['b.ts', 'c.ts', 'README.md', 'a.ts']);
  await expect.poll(() => activeTabName(window, 0)).toBe('b.ts');

  await rowOf(window, b).dragTo(tab(/^README\.md/), { targetPosition: await rightHalf(/^README\.md/) });
  await expect.poll(() => tabNames(window, 0)).toEqual(['c.ts', 'README.md', 'b.ts', 'a.ts']);
  await expect(groups(window)).toHaveCount(1);
});

// 第 239 轮:组内 tab 栏落点与 dock 落点同色(--md-drop-background),HC 下同样画 2px dashed contrastActiveBorder 内嵌轮廓
test('高对比度深 / 浅:拖到 tab 栏的落点高亮同 dock 落点(底色 + 2px dashed contrastActiveBorder)', async ({ window, workspaceRoot }) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  await openTreeItem(window, 'README.md');
  await expandTreeItem(window, 'src');
  await expect(rowOf(window, a)).toBeVisible({ timeout: 10_000 });
  const tablist = groups(window).nth(0).getByRole('tablist', { name: EDITOR_TABS });
  for (const [theme, border, fill] of [
    ['hcDark', 'rgb(243, 133, 24)', 'rgba(0, 0, 0, 0)'],
    ['hcLight', 'rgb(0, 107, 189)', 'rgba(15, 74, 133, 0.5)'],
  ] as const) {
    await window.evaluate((t) => globalThis.__continuoTest!.setSettingValue('general.theme', t), theme);
    const row = (await rowOf(window, a).boundingBox())!;
    const bar = (await tablist.boundingBox())!;
    await window.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await window.mouse.down();
    await window.mouse.move(row.x + row.width / 2 + 20, row.y + row.height / 2, { steps: 4 });
    await window.mouse.move(bar.x + bar.width - 10, bar.y + bar.height / 2, { steps: 8 });
    const drop = window.locator('[data-tab-bar-drop]');
    await expect(drop).toHaveCount(1, { timeout: 5_000 });
    const style = await drop.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { outline: `${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}`, fill: cs.backgroundColor };
    });
    expect(style).toEqual({ outline: `2px dashed ${border}`, fill });
    await window.mouse.up();
    await expect(drop).toHaveCount(0);
  }
});

test('拖到终端 → 插入转义后的绝对路径(多选空格分隔),不回车', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'my file.txt'), 'x\n');
  const spaced = path.join(workspaceRoot, 'my file.txt');
  const readme = path.join(workspaceRoot, 'README.md');
  await expect(rowOf(window, spaced)).toBeVisible({ timeout: 10_000 });

  await waitForTestHooks(window);
  expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(window.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveAttribute('aria-selected', 'true', {
    timeout: 15_000,
  });
  await expect(window.getByRole('textbox', { name: TERMINAL_INPUT })).toBeVisible({ timeout: 15_000 });
  const terminalText = () => window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');
  await expect.poll(terminalText, { timeout: 15_000 }).not.toBe('');

  // ⌘ 单击只加选不打开文件(单击会以预览打开,编辑器会盖住同组的终端)
  await rowOf(window, readme).click({ modifiers: [MOD] });
  await rowOf(window, spaced).click({ modifiers: [MOD] });
  await expect(window.locator('[role=treeitem][aria-selected=true]')).toHaveCount(2);
  const host = window.locator('[data-testid=terminal-panel-view-xterm-host]');
  // 拖动预览(VSCode getDragLabel):记下 setDragImage 时标签的文字
  await window.evaluate(() => {
    const w = window as unknown as { __dragLabels: string[] };
    w.__dragLabels = [];
    const original = DataTransfer.prototype.setDragImage;
    DataTransfer.prototype.setDragImage = function (image, x, y) {
      w.__dragLabels.push(image.textContent ?? '');
      original.call(this, image, x, y);
    };
  });
  // 手动拖动:经过终端时显示放置高亮(VSCode .terminal-drop-overlay),松手后移除
  const overlay = window.locator('[data-terminal-drop-overlay]');
  await rowOf(window, spaced).hover();
  await window.mouse.down();
  const box = (await host.boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
  await expect(overlay).toHaveCount(1);
  expect(await overlay.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await window.mouse.up();
  await expect(overlay).toHaveCount(0);
  expect(await window.evaluate(() => (window as unknown as { __dragLabels: string[] }).__dragLabels)).toEqual(['2']);
  // 终端按屏幕宽度折行:去掉换行再比
  const flat = async () => (await terminalText()).replace(/\n/g, '');
  const expected = `${readme} '${spaced}'`;
  await expect.poll(flat, { timeout: 10_000 }).toContain(expected);
  // 没有回车:命令没执行(不会出现 shell 对 README 的报错 / 新提示符),输入仍在当前行
  await window.waitForTimeout(500);
  expect(await flat()).not.toMatch(/permission denied|command not found/i);
  // 页面内焦点(toBeActiveElement 不看 document.hasFocus():beforeEach 关了焦点模拟,系统前台被别的应用抢走时 hasFocus 为 false)
  await expect(window.getByRole('textbox', { name: TERMINAL_INPUT })).toBeActiveElement();
});

// 编辑器组浮动盖在终端上:落点是最上层的浮动组(VSCode 终端拖放控制器只收落在终端自身 DOM 上的事件),
// 修前终端的文档级捕获监听只按坐标判断,把路径插进了下面的终端、浮动组没打开文件。
// 浮动组只来自旧布局恢复(dock 已关掉浮动入口),用预置布局构造。
test.describe(() => {
  test.use({ dockLayout: FLOATING_EDITOR_LAYOUT });
  test('编辑器组浮在终端上 → 拖到浮动组在浮动组打开,不插进下面的终端', async ({ window, workspaceRoot }) => {
    const a = path.join(workspaceRoot, 'src/a.ts');
    await expect(rowOf(window, path.join(workspaceRoot, 'README.md'))).toBeVisible({ timeout: 10_000 });
    await openTreeItem(window, 'README.md');
    await expect.poll(() => tabNames(window, 0)).toEqual(['README.md']);
    await expandTreeItem(window, 'src');
    await expect(rowOf(window, a)).toBeVisible();
    await waitForTestHooks(window);
    const at = await floatEditorOverTerminal(window);

    const floating = window.locator('.dv-resize-container [data-editor-panel-root]');
    const box = (await floating.boundingBox())!;
    await rowOf(window, a).dragTo(floating, { targetPosition: { x: at.x - box.x, y: at.y - box.y } });
    await expect
      .poll(() =>
        floating
          .getByRole('tablist', { name: EDITOR_TABS })
          .getByRole('tab')
          .evaluateAll((els) => els.map((el) => (el.getAttribute('title') ?? '').replace(/ ?[(（](?:preview|预览|미리보기)[)）]$/, '').split(/[\\/]/).pop())),
      )
      .toEqual(['README.md', 'a.ts']);
    await window.waitForTimeout(300);
    const flat = (await window.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '')).replace(/\n/g, '');
    expect(flat).not.toContain(a);
  });
});

test('拖到编辑器内容区(md 源码 / 编辑视图、ts;中央与边缘)只打开,不改当前文档;⇧ 放下插入链接 / 路径', async ({
  window,
  workspaceRoot,
}) => {
  test.setTimeout(90_000);
  const readme = path.join(workspaceRoot, 'README.md');
  const a = path.join(workspaceRoot, 'src/a.ts');
  const b = path.join(workspaceRoot, 'src/b.ts');
  const readmeText = readFileSync(readme, 'utf8');
  const aText = readFileSync(a, 'utf8');
  const content = groups(window).nth(0);
  const editorText = () => content.locator('.cm-content, .ProseMirror').first().innerText();
  await expect(rowOf(window, readme)).toBeVisible({ timeout: 10_000 });
  await expandTreeItem(window, 'src');
  await expect(rowOf(window, a)).toBeVisible();

  // md 源码视图:拖到中央 → 打开 a.ts;README 不变
  await openTreeItem(window, 'README.md');
  await editorModeButton(window, EDITOR_MODE_SOURCE).click();
  await expect(content.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  await rowOf(window, a).dragTo(content.locator('.cm-content'));
  await expect.poll(() => activeTabName(window, 0)).toBe('a.ts');
  // ts:拖到中央 → 打开 b.ts;a.ts 不变
  await rowOf(window, b).dragTo(content.locator('.cm-content'));
  await expect.poll(() => activeTabName(window, 0)).toBe('b.ts');
  await openTreeItem(window, 'a.ts');
  await expect.poll(() => activeTabName(window, 0)).toBe('a.ts');
  expect((await editorText()).trim()).toBe(aText.trim());

  // md 编辑视图:拖到中央 → 打开;拖到右边缘 → 拆分打开;README 不变
  await openTreeItem(window, 'README.md');
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = content.locator('.ProseMirror');
  await expect(pm).toBeVisible({ timeout: 10_000 });
  await rowOf(window, b).dragTo(pm);
  await expect.poll(() => activeTabName(window, 0)).toBe('b.ts');
  await openTreeItem(window, 'README.md');
  await expect(pm).toBeVisible({ timeout: 10_000 });
  const box = (await content.boundingBox())!;
  await rowOf(window, a).dragTo(content, { targetPosition: { x: box.width - 8, y: box.height / 2 } });
  await expect(groups(window)).toHaveCount(2);
  await expect.poll(() => tabNames(window, 1)).toEqual(['a.ts']);
  await expect(pm).toHaveText('Test Workspace');
  await window.waitForTimeout(1_500); // 自动保存的防抖过后,磁盘上也没变
  expect(readFileSync(readme, 'utf8')).toBe(readmeText);
  expect(readFileSync(a, 'utf8')).toBe(aText);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0);

  // ⇧ 放下:md 编辑视图插入相对链接,不打开新 tab
  await window.keyboard.down('Shift');
  await rowOf(window, b).dragTo(pm);
  await window.keyboard.up('Shift');
  await expect(pm.locator('a', { hasText: 'b.ts' })).toBeVisible({ timeout: 5_000 });
  await expect.poll(() => tabNames(window, 0)).toEqual(['README.md', 'a.ts', 'b.ts']);
  await expect.poll(() => activeTabName(window, 0)).toBe('README.md');
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect.poll(() => readFileSync(readme, 'utf8')).toContain('[b.ts](src/b.ts)');
});

// 第 164 轮:⇧ 拖到非文本区(图片预览)什么都不打开 —— dockview 遇 ⇧ 不接收、编辑器面板不处理资源管理器拖动。
// 非文本区没有可插入的地方:照常在该组打开(同 Finder 文件,os-file-drop)。
test('⇧ 拖到非活动组的图片预览上 → 在该组打开', async ({ window, workspaceRoot }) => {
  writeFileSync(
    path.join(workspaceRoot, 'pic.png'),
    Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c6360f8cfc0000003010100c9fe92ef0000000049454e44ae426082',
      'hex',
    ),
  );
  const readme = path.join(workspaceRoot, 'README.md');
  const pic = path.join(workspaceRoot, 'pic.png');
  await expect(rowOf(window, pic)).toBeVisible({ timeout: 10_000 });
  await openTreeItem(window, 'README.md');
  await expect.poll(() => tabNames(window, 0)).toEqual(['README.md']);
  const content = groups(window).nth(0);
  const box = (await content.boundingBox())!;
  await rowOf(window, pic).dragTo(content, { targetPosition: { x: box.width - 8, y: box.height / 2 } });
  await expect(groups(window)).toHaveCount(2);
  const second = groups(window).nth(1);
  await expect(second.locator('img').first()).toBeVisible({ timeout: 10_000 });
  await content.locator('.cm-content, .ProseMirror').first().click();
  await window.keyboard.down('Shift');
  await rowOf(window, readme).dragTo(second); // 组中央 = 图片预览区
  await window.keyboard.up('Shift');
  await expect.poll(() => tabNames(window, 1)).toEqual(['pic.png', 'README.md']);
  await expect.poll(() => activeTabName(window, 1)).toBe('README.md');
  expect(await tabNames(window, 0)).toEqual(['README.md']);
  await expect(groups(window)).toHaveCount(2);
});
