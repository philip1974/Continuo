// 资源管理器排序方式(VSCode explorer.sortOrder):切换设置 → 已加载目录按新方式重排。BDD: src/__tests__/explorer-sort-order/
import { utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { explorerTreeItem } from './helpers/explorer';
import { waitForTestHooks } from './helpers/app-ready';

test('default / mixed / filesFirst / type / modified', async ({ window, workspaceRoot }) => {
  const now = Date.now() / 1000;
  await writeFile(path.join(workspaceRoot, 'old.ts'), 'old');
  await writeFile(path.join(workspaceRoot, 'new.json'), '{}');
  await utimes(path.join(workspaceRoot, 'old.ts'), now - 1000, now - 1000);
  await utimes(path.join(workspaceRoot, 'new.json'), now + 600, now + 600);
  await expect(explorerTreeItem(window, /^new\.json$/)).toBeVisible({ timeout: 10_000 });
  await expect(explorerTreeItem(window, /^old\.ts$/)).toBeVisible();

  const order = () =>
    window.getByRole('treeitem').evaluateAll((els) => els.map((el) => (el.getAttribute('title') ?? '').split(/[\\/]/).pop()));
  await expect.poll(order).toEqual(['src', 'new.json', 'old.ts', 'README.md']);

  await waitForTestHooks(window);
  const set = (v: string) =>
    window.evaluate((value) => globalThis.__continuoTest!.setSettingValue('explorer.sortOrder', value), v);

  await set('mixed');
  await expect.poll(order).toEqual(['new.json', 'old.ts', 'README.md', 'src']);
  await set('filesFirst');
  await expect.poll(order).toEqual(['new.json', 'old.ts', 'README.md', 'src']);
  await set('type');
  await expect.poll(order).toEqual(['src', 'new.json', 'README.md', 'old.ts']);
  await set('modified');
  await expect.poll(order).toEqual(['src', 'new.json', 'README.md', 'old.ts']);
  await set('default');
  await expect.poll(order).toEqual(['src', 'new.json', 'old.ts', 'README.md']);
});
