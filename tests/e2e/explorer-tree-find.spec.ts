// 资源管理器树内查找(VSCode list.find):树获焦按 ⌥⌘F(其它 Ctrl+Alt+F)→ 树顶查找条;键入 → 命中字符高亮、命中数;
// 「筛选」→ 只留命中项与祖先目录;Esc → 关闭,焦点回树的命中项。BDD: src/__tests__/explorer-tree-find/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { expandTreeItem, explorerTreeItem } from './helpers/explorer';

const FIND_INPUT = /^(键入以搜索|键入以筛选|Type to search|Type to filter|검색할 내용 입력|필터링할 내용 입력)$/;
const FILTER = /^(筛选|Filter|필터)$/;

test('⌥⌘F 打开查找 → 高亮命中 → 筛选 → Esc 关闭并把焦点留在命中项上', async ({ window }) => {
  // 测焦点:关掉 Playwright 的焦点模拟,按真实焦点判定
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });

  await expandTreeItem(window, /^src$/);
  await expect(explorerTreeItem(window, /^b\.ts$/)).toBeVisible({ timeout: 10_000 });
  await explorerTreeItem(window, /^README\.md$/).click();
  await expect(window.locator(':focus')).toHaveAttribute('role', 'treeitem');

  await window.keyboard.press('ControlOrMeta+Alt+KeyF');
  const input = window.getByRole('textbox', { name: FIND_INPUT });
  await expect(input).toBeActiveElement({ timeout: 5_000 });

  await input.pressSequentially('bts');
  const bRow = explorerTreeItem(window, /^b\.ts$/);
  await expect(bRow.locator('mark')).toHaveCount(2, { timeout: 5_000 }); // 「b」「.ts」里的 t / s 合并成连续段
  await expect(explorerTreeItem(window, /^a\.ts$/).locator('mark')).toHaveCount(0);
  await expect(window.getByRole('status').filter({ hasText: /^(1 个结果|1 result|결과 1개)$/ })).toBeVisible();
  // 高亮模式:不命中的行照常显示
  await expect(explorerTreeItem(window, /^a\.ts$/)).toBeVisible();

  await window.getByRole('button', { name: FILTER }).click();
  await expect(window.getByRole('treeitem', { name: /^a\.ts$/ })).toHaveCount(0);
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toHaveCount(0);
  await expect(explorerTreeItem(window, /^src$/)).toBeVisible();
  await expect(bRow).toBeVisible();

  await input.press('Escape');
  await expect(input).toBeHidden();
  await expect(explorerTreeItem(window, /^README\.md$/)).toBeVisible();
  await expect(bRow.locator('mark')).toHaveCount(0);
  await expect(bRow).toBeActiveElement();
});

test('筛选模式:读屏的「第几项,共几项」按显示中的行计算(VSCode visibleChildIndex / visibleChildrenCount)', async ({ window, workspaceRoot }) => {
  for (const n of ['c0', 'c1', 'c2']) writeFileSync(path.join(workspaceRoot, 'src', `${n}.ts`), '\n');
  await expandTreeItem(window, /^src$/);
  const c1 = explorerTreeItem(window, /^c1\.ts$/);
  await expect(c1).toBeVisible({ timeout: 10_000 });
  await c1.click();

  await window.keyboard.press('ControlOrMeta+Alt+KeyF');
  const input = window.getByRole('textbox', { name: FIND_INPUT });
  await expect(input).toBeActiveElement({ timeout: 5_000 });
  await input.pressSequentially('c1');
  await expect(c1.locator('mark')).not.toHaveCount(0, { timeout: 5_000 });
  // 高亮模式:全部显示,按全部子项(src 下 a、b、c0、c1、c2)
  await expect(c1).toHaveAttribute('aria-posinset', '4');
  await expect(c1).toHaveAttribute('aria-setsize', '5');

  await window.getByRole('button', { name: FILTER }).click();
  await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toHaveCount(0);
  const src = explorerTreeItem(window, /^src$/);
  await expect(src).toHaveAttribute('aria-posinset', '1');
  await expect(src).toHaveAttribute('aria-setsize', '1');
  await expect(c1).toHaveAttribute('aria-posinset', '1');
  await expect(c1).toHaveAttribute('aria-setsize', '1');
  await expect(c1).toHaveAttribute('aria-level', '2');
});
