// Finder(外部文件)拖动经过资源管理器树、没在树上放下就离开(拖出窗口 / 放到别处 / Esc 取消)后,
// 树的键盘导航照常:↓ 移动焦点(选中不变)、PageDown 按可视区移动、查找筛选模式只在显示中的行间移动
// (BDD: src/__tests__/explorer-dropzone/ 「拖动状态」)。
// Finder 拖动在渲染进程构造带 File 的 DataTransfer 派发(真实 Finder 拖放 Playwright 驱动不了)。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { explorerTreeItem } from './helpers/explorer';

async function realFocus(window: Page): Promise<void> {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
}

const activeName = (window: Page) =>
  window.evaluate(() => {
    const a = document.activeElement;
    return a?.getAttribute('role') === 'treeitem' ? a.getAttribute('aria-label') : (a?.tagName ?? null);
  });

type Ending = 'leave-window' | 'drop-elsewhere' | 'escape';

/** Finder 文件拖过 title 行(dragenter / dragover),再按 ending 结束,不在树上放下。 */
async function foreignDragOverThenAway(window: Page, title: string, ending: Ending): Promise<void> {
  await window.evaluate(
    ({ title, ending }) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'from-finder.txt'));
      const fire = (target: EventTarget, type: string, relatedTarget: EventTarget | null = null) =>
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, relatedTarget }));
      const row = document.querySelector(`[role=treeitem][title="${title}"]`)!;
      fire(row, 'dragenter');
      fire(row, 'dragover');
      if (ending === 'drop-elsewhere') {
        // 拖到状态栏放下(树外)
        const bar = document.querySelector('[data-workbench-part="statusbar"]')!;
        fire(row, 'dragleave', bar);
        fire(bar, 'dragenter', row);
        fire(bar, 'dragover');
        fire(bar, 'drop');
      } else {
        // 拖出窗口 / Esc 取消:浏览器只向当前元素派 dragleave(relatedTarget 为空),不派 drop / dragend
        fire(row, 'dragleave');
      }
    },
    { title, ending },
  );
  if (ending === 'escape') await window.keyboard.press('Escape');
  // 库的行 dragleave 在 100ms 后才收尾
  await window.waitForTimeout(250);
}

const FIND_INPUT = /^(键入以搜索|键入以筛选|Type to search|Type to filter|검색할 내용 입력|필터링할 내용 입력)$/;
const FILTER = /^(筛选|Filter|필터)$/;

test('Finder 拖动经过树后拖出窗口:查找「筛选」模式下 ↓ 仍只在显示中的行间移动', async ({ window, workspaceRoot }) => {
  await realFocus(window);
  for (const n of ['a-keep.txt', 'b-other.txt', 'c-keep.txt']) writeFileSync(path.join(workspaceRoot, n), 'x\n');
  const aKeep = path.join(workspaceRoot, 'a-keep.txt');
  await expect(explorerTreeItem(window, /^a-keep\.txt$/)).toBeVisible({ timeout: 10_000 });
  await explorerTreeItem(window, /^a-keep\.txt$/).click();
  await window.keyboard.press('ControlOrMeta+Alt+KeyF');
  const input = window.getByRole('textbox', { name: FIND_INPUT });
  await expect(input).toBeActiveElement({ timeout: 5_000 });
  await input.pressSequentially('keep');
  await window.getByRole('button', { name: FILTER }).click();
  await expect(window.getByRole('treeitem', { name: /^b-other\.txt$/ })).toHaveCount(0);

  await foreignDragOverThenAway(window, aKeep, 'leave-window');
  await explorerTreeItem(window, /^a-keep\.txt$/).click();
  await expect.poll(() => activeName(window)).toBe('a-keep.txt');
  await window.keyboard.press('ArrowDown');
  await expect.poll(() => activeName(window)).toBe('c-keep.txt');
  // ↓ 只移焦点(VSCode explorer 无 selectionNavigation):选中仍是单击的 a-keep.txt
  await expect(explorerTreeItem(window, /^a-keep\.txt$/)).toHaveAttribute('aria-selected', 'true');
});

for (const ending of ['leave-window', 'drop-elsewhere', 'escape'] as const) {
  test(`Finder 拖动经过树后 ${ending}:↓、PageDown 照常移动焦点(选中不变)`, async ({ window, workspaceRoot }) => {
    await realFocus(window);
    for (let i = 0; i < 80; i += 1) writeFileSync(path.join(workspaceRoot, `p${String(i).padStart(2, '0')}.txt`), 'x\n');
    const p00 = path.join(workspaceRoot, 'p00.txt');
    await expect(explorerTreeItem(window, /^p00\.txt$/)).toBeVisible({ timeout: 10_000 });
    await explorerTreeItem(window, /^p00\.txt$/).click();
    await expect.poll(() => activeName(window)).toBe('p00.txt');

    await foreignDragOverThenAway(window, p00, ending);
    await explorerTreeItem(window, /^p00\.txt$/).click();
    await expect.poll(() => activeName(window)).toBe('p00.txt');

    await window.keyboard.press('ArrowDown');
    await expect.poll(() => activeName(window)).toBe('p01.txt');
    await expect(explorerTreeItem(window, /^p01\.txt$/)).toHaveAttribute('aria-selected', 'false');
    await expect(explorerTreeItem(window, /^p00\.txt$/)).toHaveAttribute('aria-selected', 'true');

    await window.keyboard.press('PageDown');
    await expect.poll(() => activeName(window)).not.toBe('p01.txt');
    const focused = await activeName(window);
    expect(focused).toMatch(/^p\d\d\.txt$/);
    await expect(window.locator('[role=treeitem][aria-selected="true"]')).toHaveCount(1);
    await expect(explorerTreeItem(window, /^p00\.txt$/)).toHaveAttribute('aria-selected', 'true');
  });
}
