// 嵌套 40 层的文件:⌘P 与在文件中查找都能找到(VSCode Quick Open / ripgrep 无深度限制;此前 32 层硬上限,更深的文件搜不到且无提示)。
// BDD: src/__tests__/quick-open/README.md、src/__tests__/workspace-search/README.md、src/__tests__/fs-adapter/README.md
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { openQuickOpen, quickOpenInput } from './helpers/palette';

const QUERY = /^(搜索|Search|검색)$/;

test('40 层深的文件:⌘P 列出、在文件中查找搜到', async ({ window, workspaceRoot }) => {
  const deep = path.join(workspaceRoot, ...Array.from({ length: 40 }, (_, i) => `d${i}`));
  mkdirSync(deep, { recursive: true });
  writeFileSync(path.join(deep, 'deep40-target.ts'), 'export const needleDeep40 = 1;\n');
  await waitForTestHooks(window);

  await openQuickOpen(window);
  await quickOpenInput(window).fill('deep40-target');
  await expect(window.locator('.wm-modal-content li').first()).toContainText('deep40-target.ts', { timeout: 10_000 });
  await window.keyboard.press('Escape');

  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await input.fill('needleDeep40');
  const panel = window.getByTestId('search-panel');
  await expect(panel.getByRole('treeitem').filter({ hasText: 'deep40-target.ts' })).toHaveCount(1, { timeout: 10_000 });
});
