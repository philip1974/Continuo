// 文件名开头 / 结尾 / 连续空格照原样显示(VSCode iconlabel.css `.label-name` white-space: pre):资源管理器行、Quick Open、
// 搜索结果文件行里 ` lead.txt` 比 `lead.txt` 宽,`a  b.txt` 比 `a b.txt` 宽(此前空白被折叠,显示相同)。
// BDD: src/__tests__/file-name-invisible-chars/README.md
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { openQuickOpen, quickOpenInput } from './helpers/palette';

const QUERY = /^(搜索|Search|검색)$/;
const NAMES = [' lead.txt', 'lead.txt', 'a  b.txt', 'a b.txt'] as const;

/** scope 内 textContent 恰为 name 的第一个(最外层)span 的渲染宽度。 */
async function widths(scope: Locator): Promise<Record<string, number>> {
  return scope.evaluate((root, names) => {
    const out: Record<string, number> = {};
    for (const name of names) {
      const span = [...root.querySelectorAll('span')].find((el) => el.textContent === name);
      out[name] = span ? span.getBoundingClientRect().width : -1;
    }
    return out;
  }, NAMES as readonly string[]);
}

function expectSpacesKept(w: Record<string, number>): void {
  for (const name of NAMES) expect(w[name], name).toBeGreaterThan(0);
  expect(w[' lead.txt']!).toBeGreaterThan(w['lead.txt']! + 1);
  expect(w['a  b.txt']!).toBeGreaterThan(w['a b.txt']! + 1);
}

test('资源管理器 / Quick Open / 搜索结果:文件名空格不被吞', async ({ window, workspaceRoot }) => {
  for (const name of NAMES) writeFileSync(path.join(workspaceRoot, name), 'needleWs\n');
  await waitForTestHooks(window);

  const tree = window.getByRole('tree').first();
  await expect(tree.getByRole('treeitem')).toHaveCount(6, { timeout: 10_000 }); // src/ + README.md + 4 个
  expectSpacesKept(await widths(tree));

  await openQuickOpen(window);
  await quickOpenInput(window).fill('txt');
  const modal = window.locator('.wm-modal-content');
  await expect(modal.locator('li')).toHaveCount(4, { timeout: 10_000 });
  expectSpacesKept(await widths(modal));
  await window.keyboard.press('Escape');

  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await input.fill('needleWs');
  const panel = window.getByTestId('search-panel');
  await expect(panel.getByRole('treeitem', { expanded: true })).toHaveCount(4, { timeout: 10_000 });
  expectSpacesKept(await widths(panel));
});
