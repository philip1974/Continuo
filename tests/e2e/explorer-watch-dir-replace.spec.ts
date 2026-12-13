// 外部工具在磁盘上整个替换已加载的目录 → Explorer 显示新目录的子项,不再停在旧子项。
// 整目录换掉(旧目录移走、新目录移入;git / 移到废纸篓后移入同此)时没有任何子项事件,只有父目录点名被替换目录的事件
//(父目录列表不变);macOS 对被替换目录自身的事件被合并成「仅内容变化」,已折叠的目录则没有自己的 watcher。
// BDD: src/__tests__/explorer-watch/README.md「外部替换已加载的目录」
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';

const row = (window: import('@playwright/test').Page, name: string) =>
  window.locator('[role=treeitem]').filter({ hasText: name });

test.beforeEach(async ({ window, workspaceRoot }) => {
  mkdirSync(path.join(workspaceRoot, 'src/lib'), { recursive: true });
  writeFileSync(path.join(workspaceRoot, 'src/lib/old.ts'), 'export {};\n');
  mkdirSync(path.join(workspaceRoot, '.staging/lib2'), { recursive: true });
  writeFileSync(path.join(workspaceRoot, '.staging/lib2/replaced.ts'), 'export {};\n');
  await window.locator('text=src').first().click();
  await expect(row(window, 'lib')).toBeVisible({ timeout: 10_000 });
  await row(window, 'lib').click();
  await expect(row(window, 'old.ts')).toBeVisible({ timeout: 10_000 });
});

// 外部 shell 一条命令完成替换(与终端里执行一致,中间不给刷新留空档)。
function sh(cwd: string, script: string): void {
  execFileSync('/bin/sh', ['-c', script], { cwd });
}
const SWAP = 'mv src/lib .staging/old && mv .staging/lib2 src/lib';

test('外部整个换掉已展开的目录(旧目录移走、新目录移入)→ 显示新子项', async ({ window, workspaceRoot }) => {
  sh(workspaceRoot, SWAP);

  await expect(row(window, 'replaced.ts')).toBeVisible({ timeout: 10_000 });
  await expect(row(window, 'old.ts')).toHaveCount(0);
});

test('外部整个换掉已加载后折叠的目录 → 再展开显示新子项', async ({ window, workspaceRoot }) => {
  await row(window, 'lib').click();
  await expect(row(window, 'old.ts')).toHaveCount(0);

  sh(workspaceRoot, SWAP);
  // 等 watcher 事件送达并处理(debounce 100ms + listDir)后再展开
  await window.waitForTimeout(1000);
  await row(window, 'lib').click();

  await expect(row(window, 'replaced.ts')).toBeVisible({ timeout: 10_000 });
  await expect(row(window, 'old.ts')).toHaveCount(0);
});

test('外部 rm -rf 后重建同名目录 → 显示新子项', async ({ window, workspaceRoot }) => {
  sh(workspaceRoot, 'rm -rf src/lib && mkdir src/lib && touch src/lib/new.ts');

  await expect(row(window, 'new.ts')).toBeVisible({ timeout: 10_000 });
  await expect(row(window, 'old.ts')).toHaveCount(0);
});
