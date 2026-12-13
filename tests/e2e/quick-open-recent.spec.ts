// Quick Open 空查询先列「最近打开」(VSCode 编辑器历史,含工作区外的文件)。BDD: src/__tests__/quick-open-recent/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { test as noFolderTest } from './fixtures/electron-app';
import { openWorkspaceFile } from './helpers/editor';
import { commandPaletteInput, openCommandPalette, openQuickOpen, quickOpenInput } from './helpers/palette';

const RECENTLY_OPENED = /(最近打开|recently opened|최근에 연 항목)/;
const NO_WORKSPACE = /(尚未打开文件夹|not yet opened a folder|아직 폴더를 열지 않았습니다)/;

test('打开 b.ts 再 a.ts → ⌘P 空查询:a.ts、b.ts 排最前,首行标「最近打开」', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await openQuickOpen(window);
  await expect(quickOpenInput(window)).toHaveValue('');
  const options = window.locator('.wm-modal-content [role=option]');
  await expect(options.nth(0)).toContainText('a.ts');
  await expect(options.nth(0)).toContainText(RECENTLY_OPENED);
  await expect(options.nth(1)).toContainText('b.ts');
  await expect(options.nth(1)).not.toContainText(RECENTLY_OPENED);
  await expect(options.nth(2)).toContainText('README.md');
});

/** 工作区外的临时文件 zqxnote.txt(测试结束删除)。 */
function outsideNote(): { dir: string; file: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'qo-outside-'));
  const file = path.join(dir, 'zqxnote.txt');
  writeFileSync(file, 'note\n');
  return { dir, file };
}

/** 「文件: 打开文件…」(主进程对话框桩返回 file)→ tab 打开。 */
async function openFileViaDialog(app: ElectronApplication, win: Page, file: string): Promise<void> {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
  }, file);
  await openCommandPalette(win); // 先等界面就绪(界面语言在此之前可能尚未应用)
  const lang = await win.evaluate(() => document.documentElement.lang);
  await commandPaletteInput(win).fill(lang.startsWith('zh') ? '打开文件' : lang.startsWith('ko') ? '파일 열기' : 'open file');
  await win.getByRole('option').filter({ hasText: /(打开文件…|Open File…|파일 열기…)/ }).first().click();
  await expect(win.locator('[role=tab]').filter({ hasText: 'zqxnote.txt' })).toBeVisible({ timeout: 10_000 });
}

/** ⌘P 输入 zqx → 唯一结果为该文件(title = 绝对路径),Enter 打开不报错。 */
async function expectQuickOpenFinds(win: Page, file: string): Promise<void> {
  await openQuickOpen(win);
  await quickOpenInput(win).fill('zqx');
  const options = win.locator('.wm-modal-content [role=option]');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toHaveAttribute('title', file);
  await expect(win.locator('.wm-modal-content')).not.toContainText(NO_WORKSPACE);
  await win.keyboard.press('Enter');
  await expect(quickOpenInput(win)).toHaveCount(0);
  await expect(win.locator('[role=tab]').filter({ hasText: 'zqxnote.txt' })).toHaveCount(1);
}

test('打开文件夹后「打开文件…」打开工作区外的文件 → ⌘P 能搜到(VSCode 编辑器历史含工作区外文件)', async ({
  electronApp,
  window,
}) => {
  const { dir, file } = outsideNote();
  try {
    await expect(window.getByRole('treeitem', { name: /^README\.md$/ })).toBeVisible({ timeout: 15_000 });
    await openFileViaDialog(electronApp, window, file);
    await expectQuickOpenFinds(window, file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

noFolderTest('未打开文件夹「打开文件…」打开文件 → ⌘P 能搜到,不再只显示「尚未打开文件夹」', async ({ electronApp, window }) => {
  const { dir, file } = outsideNote();
  try {
    await openFileViaDialog(electronApp, window, file);
    await expectQuickOpenFinds(window, file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
