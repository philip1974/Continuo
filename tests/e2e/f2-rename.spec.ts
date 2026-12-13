// F2 触发重命名(headless-tree renamingFeature):选中行 + F2 进 RenameInput.
import { chmod, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';

test('选中 a.ts + F2 → RenameInput 进 + Enter 提交', async ({
  window,
  workspaceRoot,
}) => {
  // 展开 src + 单击 a.ts(选中 + 打开 editor)
  await window.locator('text=src').first().click();
  const aRow = window.locator('text=a.ts').first();
  await aRow.click();
  await expect(aRow).toBeVisible();

  // F2 — headless-tree hotkeysCoreFeature + renamingFeature 接管
  await aRow.press('F2');

  // 焦点在 RenameInput 上
  const input = window.locator('input:focus');
  await expect(input).toBeVisible({ timeout: 5_000 });

  // 全选 + 改名
  await input.press('ControlOrMeta+KeyA');
  await input.fill('aa.ts');
  await input.press('Enter');

  // 磁盘文件改名
  await expect(async () => {
    const r = await readFile(path.join(workspaceRoot, 'src/aa.ts'), 'utf8');
    expect(r).toContain('export const a');
  }).toPass({ timeout: 5_000 });
});

// 第 226 轮:重命名失败(只读目录)提示此前只有「拒绝访问」,看不出是哪个文件的什么操作;改为带原名与新名(VSCode renameInUseError)。
test.describe('重命名失败提示', () => {
  test.skip(process.platform === 'win32', 'chmod 555 在 Windows 不限制目录内改名');
  test('chmod 555 目录下 F2 改名 → 失败提示含原名与新名,磁盘不变', async ({ window, workspaceRoot }) => {
    const src = path.join(workspaceRoot, 'src');
    await window.locator('text=src').first().click();
    const aRow = window.locator('text=a.ts').first();
    await aRow.click();
    await chmod(src, 0o555);
    try {
      await aRow.press('F2');
      const input = window.locator('input:focus');
      await expect(input).toBeVisible({ timeout: 5_000 });
      await input.press('ControlOrMeta+KeyA');
      await input.fill('aa.ts');
      await input.press('Enter');
      await expect(
        window.getByText(/无法将「a\.ts」重命名为「aa\.ts」|Unable to rename “a\.ts” to “aa\.ts”|“a\.ts” 이름을 “aa\.ts”/).first(),
      ).toBeVisible({ timeout: 5_000 });
      expect((await readdir(src)).sort()).toEqual(['a.ts', 'b.ts']);
    } finally {
      await chmod(src, 0o755);
    }
  });
});
