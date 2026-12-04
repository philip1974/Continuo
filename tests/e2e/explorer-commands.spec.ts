// 资源管理器入口命令:⌘⇧E 显示并聚焦资源管理器树(侧栏隐藏时打开);命令面板「新建文件」在树焦点项所在目录打开
// 新建输入框,创建后文件在编辑器打开。BDD: src/__tests__/explorer-commands/
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { commandPaletteInput, openCommandPalette, COMMAND_LIST } from './helpers/palette';
import { DOCK_OPEN_VIEW } from './helpers/explorer';

const NEW_FILE_NAME = /^(新建文件名…|New file name…|새 파일 이름…)$/;
const NEW_FILE_COMMAND = /(新建文件…|New File…|새 파일…)/;

test('⌘⇧E:编辑器里按下 → 焦点进资源管理器树;侧栏隐藏(⌘B)时先打开再聚焦', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeActiveElement({ timeout: 10_000 });

  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await expect(window.locator('aside[data-workbench-part="sidebar"] :focus')).toHaveCount(1);

  await cm.click();
  await window.keyboard.press('ControlOrMeta+B');
  await expect(window.locator('aside[data-workbench-part="sidebar"]')).toBeHidden();
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(window.locator('aside[data-workbench-part="sidebar"]')).toBeVisible();
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
});

// 第 270 轮 B1:VSCode registerOpenViewContainerAction —— 视图显示且已获焦时再按 → 焦点回编辑器(连按在视图与编辑器间切换)
test('⌘⇧E / ⌘⇧D 连按两次:第一次聚焦视图,第二次焦点回编辑器(侧栏 / 调试视图仍显示)', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeActiveElement({ timeout: 10_000 });

  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');
  await window.keyboard.press('ControlOrMeta+Shift+E');
  await expect(cm).toBeActiveElement();
  await expect(window.locator('aside[data-workbench-part="sidebar"]')).toBeVisible();

  const debugTab = window.locator('.dv-tab').filter({ hasText: /^(调试|Debug|디버그)$/ });
  await window.keyboard.press('ControlOrMeta+Shift+D');
  await expect(debugTab).toHaveCount(1, { timeout: 10_000 });
  const debugGroup = window.locator('.dv-groupview').filter({ has: debugTab });
  await expect(debugGroup.locator(':focus')).toHaveCount(1);
  await window.keyboard.press('ControlOrMeta+Shift+D');
  await expect(cm).toBeActiveElement();
  await expect(debugTab).toBeVisible();
});

// 第 271 轮 A1-C:调试面板多实例,焦点在第二个调试面板 → ⇧⌘D 回编辑器(此前只看第一个调试面板,跳去聚焦它)
test('两个调试面板、焦点在第二个 → ⌘⇧D 焦点回编辑器', async ({ window }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeActiveElement({ timeout: 10_000 });
  const DEBUG = /^(调试|Debug|디버그)$/;
  const debugTab = window.locator('.dv-tab').filter({ hasText: DEBUG });
  await window.keyboard.press('ControlOrMeta+Shift+D');
  await expect(debugTab).toHaveCount(1, { timeout: 10_000 });
  // 在调试面板所在 dock 组的「打开视图…」再开一个调试面板(多实例,新建后获焦)
  const debugGroup = window.locator('.dv-groupview').filter({ has: debugTab });
  await debugGroup.getByRole('button', { name: DOCK_OPEN_VIEW }).click();
  await window.getByRole('menu').last().getByRole('menuitem', { name: /^(调试|Debug|디버그)(?!控制台| Console|\s*콘솔)/ }).click();
  await expect(debugTab).toHaveCount(2, { timeout: 10_000 });
  const second = window.locator('.dv-groupview').filter({ has: window.locator('.dv-tab.dv-active-tab').filter({ hasText: DEBUG }) });
  await expect(second.locator('.dv-content-container :focus')).toHaveCount(1, { timeout: 5_000 });
  await window.keyboard.press('ControlOrMeta+Shift+D');
  await expect(cm).toBeActiveElement();
});

test('命令面板「新建文件」:焦点在 src 行 → 在 src 下创建并打开,焦点进编辑器', async ({ window, workspaceRoot }) => {
  await window.locator('text=src').first().click();
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');

  await openCommandPalette(window);
  const lang = await window.evaluate(() => document.documentElement.lang);
  await commandPaletteInput(window).fill(lang.startsWith('zh') ? '新建文件' : lang.startsWith('ko') ? '새 파일' : 'New File');
  const option = window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ hasText: NEW_FILE_COMMAND })
    .first();
  await option.click();

  const input = window.getByRole('textbox', { name: NEW_FILE_NAME });
  await expect(input).toBeActiveElement({ timeout: 5_000 });
  await input.fill('from-cmd.ts');
  await input.press('Enter');

  await expect.poll(async () => (await readdir(path.join(workspaceRoot, 'src'))).sort()).toEqual([
    'a.ts',
    'b.ts',
    'from-cmd.ts',
  ]);
  await expect(window.locator('.cm-content')).toBeActiveElement({ timeout: 10_000 });
});

const REVEAL_COMMAND = /(在资源管理器视图中显示活动文件|Reveal Active File in Explorer View|탐색기 보기에서 활성 파일 표시)/;
const REVEAL_TAB_ITEM = /^(在资源管理器视图中显示|Reveal in Explorer View|탐색기 보기에 표시)$/;

test('命令面板「在资源管理器视图中显示活动文件」/ tab 右键:展开折叠的父目录,选中并聚焦活动文件的行', async ({ window }) => {
  // 测焦点:关掉 Playwright 的焦点模拟,按真实焦点判定
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  const src = window.getByRole('treeitem', { name: /^src$/ }).first();
  await src.click();
  await window.locator('text=a.ts').first().dblclick();
  const cm = window.locator('.cm-content');
  await expect(cm).toBeActiveElement({ timeout: 10_000 });
  // 折叠 src(a.ts 不再显示),焦点回编辑器
  await src.click();
  await expect(window.getByRole('treeitem', { name: /^a\.ts$/ })).toHaveCount(0);
  await cm.click();
  await expect(cm).toBeActiveElement();

  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Reveal Active File in Explorer');
  await window.getByRole('listbox', { name: COMMAND_LIST }).getByRole('option').filter({ hasText: REVEAL_COMMAND }).first().click();
  const aRow = window.getByRole('treeitem', { name: /^a\.ts$/ }).first();
  await expect(aRow).toBeActiveElement({ timeout: 5_000 });
  await expect(aRow).toHaveAttribute('aria-selected', 'true');
  await expect(src).toHaveAttribute('aria-expanded', 'true');

  // tab 右键同一定位
  await src.click();
  await expect(window.getByRole('treeitem', { name: /^a\.ts$/ })).toHaveCount(0);
  await window.getByRole('tab', { name: /a\.ts/ }).first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: REVEAL_TAB_ITEM }).click();
  await expect(aRow).toBeActiveElement({ timeout: 5_000 });
});
