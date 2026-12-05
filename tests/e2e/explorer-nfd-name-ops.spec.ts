// 第 311 轮:磁盘上 NFD 编码的文件名(Finder / HFS+ 拷来)此前改名被拒、从 Finder 拖入失败、粘贴 NFD 新建被拒
//(main 端 E274 只收 NFC,renderer 原样提交)。现 renderer 把用户输入 / 拖入的目标名转 NFC 后再校验与提交;
// 超过 255 字符的名字就地提示无效(此前输入框静默截断到 255,建出另一个名字的文件)。
// BDD: src/__tests__/explorer-rename-validation/ · src/__tests__/filename-unicode-normalization/ · src/__tests__/create-input/
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EXPLORER_NEW_FILE as NEW_FILE } from './helpers/explorer';

const NFC = 'café.md'.normalize('NFC');
const NFD = NFC.normalize('NFD');
const NEW_FILE_NAME = /^(新建文件名…|New file name…|새 파일 이름…)$/;
const INVALID = /(is not valid as a file or folder name|不能用作文件或文件夹名称|이름은 파일 또는 폴더 이름으로 사용할 수 없습니다)/;
const EXISTS = /(already exists at this location|已存在|이미 있습니다)/;
const BAD_NAME = /(Invalid file name|文件名不合法|잘못된 파일 이름)/;
const UNDO = 'ControlOrMeta+z';

const rowOf = (window: Page, p: string) => window.locator(`[role=treeitem][title="${p}"]`);

async function startRename(window: Page, p: string) {
  const row = rowOf(window, p);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.click();
  await row.press('F2');
  const input = window.locator('input:focus');
  await expect(input).toBeVisible({ timeout: 5_000 });
  return input;
}

test.describe('NFD 文件名的文件操作', () => {
  test.skip(process.platform !== 'darwin', 'APFS 保留创建时的规范化形式且规范化不敏感;其它平台 NFD / NFC 是两个文件名');

  test('F2 在 NFD 原名后追加 .bak → 改名成功,磁盘名为 NFC', async ({ window, workspaceRoot }) => {
    await writeFile(path.join(workspaceRoot, NFD), 'x');
    expect(await readdir(workspaceRoot)).toContain(NFD); // 前提:磁盘上确实是 NFD
    const input = await startRename(window, path.join(workspaceRoot, NFD));
    await expect(input).toHaveValue(NFD);
    await input.press('End');
    await input.pressSequentially('.bak');
    await expect(window.getByRole('alert').filter({ hasText: INVALID })).toHaveCount(0);
    await input.press('Enter');
    await expect(async () => {
      const names = await readdir(workspaceRoot);
      expect(names).toContain(`${NFC}.bak`);
      expect(names).not.toContain(NFD);
    }).toPass({ timeout: 5_000 });
  });

  test('NFD 原名改成同形的 NFC 名 → 不报「已存在」,文件仍在', async ({ window, workspaceRoot }) => {
    await writeFile(path.join(workspaceRoot, NFD), 'keep');
    const input = await startRename(window, path.join(workspaceRoot, NFD));
    await input.press('ControlOrMeta+KeyA');
    await window.keyboard.insertText(NFC);
    await expect(window.getByRole('alert')).toHaveCount(0);
    await input.press('Enter');
    await expect(input).toHaveCount(0);
    await expect(window.getByText(EXISTS)).toHaveCount(0);
    expect((await readdir(workspaceRoot)).map((n) => n.normalize('NFC'))).toContain(NFC);
  });

  // 第 312 轮 A1:撤销把磁盘上的 NFD 原名作为新叶名交给 main rename / createDir,此前被 E274 拒(文件名不合法)。
  // 现规整为 NFC 再提交:APFS 上与原 NFD 名是同一文件,撤销后磁盘名为 NFC。
  test('NFD 名改名后在树里 ⌘Z → 撤销成功,磁盘名为 NFC;无「文件名不合法」', async ({ window, workspaceRoot }) => {
    await writeFile(path.join(workspaceRoot, NFD), 'x');
    const input = await startRename(window, path.join(workspaceRoot, NFD));
    await input.press('End');
    await input.pressSequentially('.bak');
    await input.press('Enter');
    const bak = rowOf(window, path.join(workspaceRoot, `${NFC}.bak`));
    await expect(bak).toBeVisible({ timeout: 5_000 });
    await bak.click();
    await bak.press(UNDO);
    await expect(async () => {
      const names = await readdir(workspaceRoot);
      expect(names).toContain(NFC);
      expect(names).not.toContain(`${NFC}.bak`);
    }).toPass({ timeout: 5_000 });
    await expect(window.locator('.toast__message').filter({ hasText: BAD_NAME })).toHaveCount(0);
    await expect(rowOf(window, path.join(workspaceRoot, NFC))).toHaveAttribute('aria-selected', 'true', { timeout: 5_000 });
  });

  test('删除 NFD 名文件夹后 ⌘Z → 原位置重建(磁盘名为 NFC);无「文件名不合法」', async ({ window, workspaceRoot }) => {
    const dirNfd = NFD.replace(/\.md$/, '');
    const dirNfc = NFC.replace(/\.md$/, '');
    await mkdir(path.join(workspaceRoot, dirNfd));
    expect(await readdir(workspaceRoot)).toContain(dirNfd);
    const row = rowOf(window, path.join(workspaceRoot, dirNfd));
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.click();
    await row.press('Delete');
    await expect(window.getByRole('alertdialog')).toBeVisible();
    await window.keyboard.press('Enter'); // 焦点在「移到废纸篓」(E2E 移到 <userData>/e2e-trash)
    await expect.poll(async () => (await readdir(workspaceRoot)).includes(dirNfd)).toBe(false);
    const readme = rowOf(window, path.join(workspaceRoot, 'README.md'));
    await readme.click();
    await readme.press(UNDO);
    await expect(async () => {
      const names = await readdir(workspaceRoot);
      expect(names).toContain(dirNfc);
      expect(names).not.toContain(dirNfd);
    }).toPass({ timeout: 5_000 });
    expect((await stat(path.join(workspaceRoot, dirNfc))).isDirectory()).toBe(true);
    await expect(window.locator('.toast__message').filter({ hasText: BAD_NAME })).toHaveCount(0);
  });

  test('从 Finder 拖入 NFD 名的文件 → 写入成功,磁盘名为 NFC', async ({ window, workspaceRoot }) => {
    await expect(rowOf(window, path.join(workspaceRoot, 'README.md'))).toBeVisible({ timeout: 10_000 });
    await window.evaluate((name) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['dropped'], name));
      const tree = document.querySelector('[role=tree]')!;
      for (const type of ['dragenter', 'dragover', 'drop']) {
        tree.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      }
    }, NFD);
    await expect(async () => {
      expect(await readdir(workspaceRoot)).toContain(NFC);
    }).toPass({ timeout: 5_000 });
    expect(await readdir(workspaceRoot)).not.toContain(NFD);
  });
});

test('新建文件:粘贴 256 字符的名字 → 就地提示无效,不截断、不建文件', async ({ window, workspaceRoot }) => {
  await window.locator('text=src').first().click();
  await window.locator('text=src').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: NEW_FILE }).click();
  const input = window.getByRole('textbox', { name: NEW_FILE_NAME });
  await expect(input).toBeVisible();
  const long = `${'b'.repeat(252)}.txt`;
  await input.focus();
  await window.keyboard.insertText(long);
  await expect(input).toHaveValue(long);
  await expect(window.getByRole('alert').filter({ hasText: INVALID })).toBeVisible();
  await input.press('Enter');
  await expect(input).toBeVisible();
  const truncated = await stat(path.join(workspaceRoot, 'src', long.slice(0, 255)))
    .then(() => true)
    .catch(() => false);
  expect(truncated).toBe(false);
  expect((await readdir(path.join(workspaceRoot, 'src'))).sort()).toEqual(['a.ts', 'b.ts']);
});
