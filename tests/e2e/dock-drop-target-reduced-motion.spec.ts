// dock 拖放落点高亮在「减少动态效果」下不做位移 / 尺寸补间(BDD: src/__tests__/animation-contracts/ README「dockview 落点高亮」)。
// dockview 原 .dv-drop-target-selection 70ms、.dv-drop-target-anchor 300ms 补间 top / left / width / height;VSCode
// editordroptarget.css 的 overlay-move-transition 只在 .monaco-enable-motion 下。真实拖动读落点高亮的计算样式。
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { expandTreeItem, openTreeItem } from './helpers/explorer';

/** 页面里临时挂一个 dockview 根级落点锚(.dv-drop-target-container > .dv-drop-target-anchor),读其 transition-duration。 */
const anchorDuration = (window: Page): Promise<string> =>
  window.evaluate(() => {
    const root = document.querySelector('.dockview-theme-abyss') ?? document.body;
    const box = document.createElement('div');
    box.className = 'dv-drop-target-container';
    const anchor = document.createElement('div');
    anchor.className = 'dv-drop-target-anchor';
    box.append(anchor);
    root.append(box);
    const d = getComputedStyle(anchor).transitionDuration;
    box.remove();
    return d;
  });

test('减少动态效果:dock 落点高亮跳到位,不做 top / left / width / height 补间', async ({ window, workspaceRoot }) => {
  await expandTreeItem(window, /^src$/);
  await openTreeItem(window, /^a\.ts$/);
  const content = window.locator('[data-editor-panel-root]').first();
  await expect(content).toBeVisible({ timeout: 10_000 });
  const row = window.locator(`[role=treeitem][title="${path.join(workspaceRoot, 'src', 'b.ts')}"]`);
  const selection = window.locator('.dv-drop-target-selection');

  // 资源管理器的文件按住拖到编辑器组(不放下):dockview 显示落点高亮
  const a = (await row.boundingBox())!;
  const b = (await content.boundingBox())!;
  await window.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await window.mouse.down();
  await window.mouse.move(a.x + a.width / 2 + 6, a.y + a.height / 2 + 6, { steps: 3 });
  await window.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 40, { steps: 10 });
  await window.mouse.move(b.x + b.width / 2 + 1, b.y + b.height / 2 + 41, { steps: 2 });
  await expect(selection).toBeVisible({ timeout: 5_000 });

  // 常规模式保留 dockview 原动效(证明选择器对得上)
  expect(await selection.evaluate((el) => getComputedStyle(el).transitionDuration)).not.toMatch(/^0s(, 0s)*$/);
  expect(await anchorDuration(window)).not.toMatch(/^0s(, 0s)*$/);

  await window.emulateMedia({ reducedMotion: 'reduce' });
  expect(await selection.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s');
  expect(await anchorDuration(window)).toBe('0s');

  // 拖到组的右缘:高亮立即缩成右半,无进行中的过渡
  await window.mouse.move(b.x + b.width - 8, b.y + b.height / 2, { steps: 4 });
  expect(await selection.evaluate((el) => el.getAnimations().length)).toBe(0);

  await window.keyboard.press('Escape');
  await window.mouse.up();
});
