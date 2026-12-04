// 新建文件 / 文件夹时一次输入嵌套路径(VSCode 同款逐级创建中间目录);⌘Z 只撤销新建的那一项,中间目录不动。
// BDD: src/__tests__/explorer-create-nested/
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import {
  EXPLORER_NEW_FILE,
  EXPLORER_NEW_FILE_PLACEHOLDER,
  EXPLORER_NEW_FOLDER,
  EXPLORER_NEW_FOLDER_PLACEHOLDER,
} from './helpers/explorer';

const rowOf = (window: import('@playwright/test').Page, p: string) =>
  window.locator(`[role=treeitem][title="${p}"]`);

const kindOf = (p: string): Promise<'file' | 'dir' | null> =>
  stat(p)
    .then((s) => (s.isDirectory() ? ('dir' as const) : ('file' as const)))
    .catch(() => null);

const UNDO = 'ControlOrMeta+z';

// 关掉 CDP 焦点模拟:焦点断言反映真实的焦点落点(不被模拟成「窗口总是聚焦」掩盖)。
test.beforeEach(async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
});
const TRASH_BUTTON = /^(移到废纸篓|Move to Trash|휴지통으로 이동)$/;

test('右键 src →「新建文件」输入 na/nb/nc.ts:逐级建出,树展开到新文件并选中、编辑器打开;⌘Z 确认后只撤销 nc.ts,中间目录与其后放进 na 的文件保留', async ({
  window,
  workspaceRoot,
}) => {
  const srcDir = path.join(workspaceRoot, 'src');
  const src = rowOf(window, srcDir);
  await expect(src).toBeVisible({ timeout: 10_000 });
  await src.click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_NEW_FILE }).click();
  const input = window.getByRole('textbox', { name: EXPLORER_NEW_FILE_PLACEHOLDER });
  await input.fill('na/nb/nc.ts');
  await input.press('Enter');

  const leaf = path.join(srcDir, 'na', 'nb', 'nc.ts');
  await expect.poll(() => kindOf(leaf)).toBe('file');
  await expect(input).toHaveCount(0);
  await expect(window.locator('header').first()).toContainText('nc.ts', { timeout: 10_000 });
  const leafRow = rowOf(window, leaf);
  await expect(leafRow).toBeVisible({ timeout: 5_000 });
  await expect(leafRow).toHaveAttribute('aria-selected', 'true');
  await expect(rowOf(window, path.join(srcDir, 'na'))).toHaveAttribute('aria-expanded', 'true');
  await expect(rowOf(window, path.join(srcDir, 'na', 'nb'))).toHaveAttribute('aria-expanded', 'true');

  // 之后外部往 na/ 里放了别的文件:撤销新建只删 nc.ts(VSCode CreateOperation 撤销 = DeleteEdit 新建的那一项),
  // 中间目录与 keep.txt 不动
  const keep = path.join(srcDir, 'na', 'keep.txt');
  await writeFile(keep, 'keep');

  await leafRow.click();
  await leafRow.press(UNDO);
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toContainText(/[“「]nc\.ts[”」]/);
  await expect(dialog).not.toContainText(/[“「]na[”」]/);
  await expect(dialog.getByRole('button', { name: TRASH_BUTTON })).toBeActiveElement();
  await window.keyboard.press('Enter');
  await expect.poll(() => kindOf(leaf)).toBe(null);
  expect(await kindOf(path.join(srcDir, 'na', 'nb'))).toBe('dir');
  expect(await kindOf(keep)).toBe('file');
  expect(await kindOf(srcDir)).toBe('dir');
  expect(await kindOf(path.join(srcDir, 'a.ts'))).toBe('file');
});

test('「新建文件夹」输入 da/db:逐级建出两个目录,展开到 db 并选中', async ({ window, workspaceRoot }) => {
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(src).toBeVisible({ timeout: 10_000 });
  await src.click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_NEW_FOLDER }).click();
  const input = window.getByRole('textbox', { name: EXPLORER_NEW_FOLDER_PLACEHOLDER });
  await input.fill('da/db');
  await input.press('Enter');
  const db = path.join(workspaceRoot, 'src', 'da', 'db');
  await expect.poll(() => kindOf(db)).toBe('dir');
  await expect(rowOf(window, db)).toHaveAttribute('aria-selected', 'true', { timeout: 5_000 });
});

test('含 .. 的嵌套路径 → 输入框保留并提示无效名称,磁盘不动', async ({ window, workspaceRoot }) => {
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(src).toBeVisible({ timeout: 10_000 });
  await src.click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_NEW_FILE }).click();
  const input = window.getByRole('textbox', { name: EXPLORER_NEW_FILE_PLACEHOLDER });
  await input.fill('x/../../escape.ts');
  await input.press('Enter');
  await expect(window.getByRole('alert')).toBeVisible({ timeout: 5_000 });
  await expect(input).toBeVisible();
  expect(await kindOf(path.join(workspaceRoot, 'src', 'x'))).toBe(null);
  expect(await kindOf(path.join(path.dirname(workspaceRoot), 'escape.ts'))).toBe(null);
});

// VSCode 新建与重命名同用 validateFileName:非法名边输入边提示(不必回车),文案与重命名同一句
test('新建文件输入 a:b.ts → 不回车即提示「不能用作文件或文件夹名称」(同重命名),输入框 aria-invalid;Enter 不创建', async ({
  window,
  workspaceRoot,
}) => {
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(src).toBeVisible({ timeout: 10_000 });
  await src.click({ button: 'right' });
  await window.getByRole('menuitem', { name: EXPLORER_NEW_FILE }).click();
  const input = window.getByRole('textbox', { name: EXPLORER_NEW_FILE_PLACEHOLDER });
  await input.fill('a:b.ts');
  const alert = window.getByRole('alert');
  await expect(alert).toHaveText(
    /^(名称「a:b\.ts」不能用作文件或文件夹名称。请选择其他名称。|The name “a:b\.ts” is not valid as a file or folder name\. Please choose a different name\.|“a:b\.ts” 이름은 파일 또는 폴더 이름으로 사용할 수 없습니다\. 다른 이름을 선택하세요\.)$/,
  );
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.press('Enter');
  await expect(input).toBeVisible();
  await expect(alert).toBeVisible();
  expect(await kindOf(path.join(workspaceRoot, 'src', 'a:b.ts'))).toBe(null);
});
