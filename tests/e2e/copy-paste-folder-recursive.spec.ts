// 文件夹 copy + paste 到同目录 → 'src copy/' 出现含子文件;文件夹内相对符号链接原样保留(不改写成指向原文件夹)。
import { mkdir, readFile, readlink, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';

const COPY = /^(复制|Copy|복사)$/;
const PASTE = /^(粘贴|Paste|붙여넣기)$/;

async function copySrcAndPasteToRoot(window: Page): Promise<void> {
  await expect(window.locator('text=src').first()).toBeVisible({
    timeout: 10_000,
  });

  await window.locator('text=src').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: COPY }).click();

  // paste 到根:右键 FolderTree 滚动区底部空白(target=null,createParent=root)
  const aside = window.locator('aside').nth(1);
  const scroll = aside.locator('.overflow-auto.bg-canvas').first();
  const box = await scroll.boundingBox();
  if (!box) throw new Error('scroll box null');
  await scroll.click({
    button: 'right',
    position: {
      x: box.width / 2,
      y: Math.max(box.height - 30, box.height * 0.85),
    },
  });
  await window.getByRole('menuitem', { name: PASTE }).click();
}

test('copy src + paste 同目录 → src copy 出现 + 含 a.ts/b.ts', async ({
  window,
  workspaceRoot,
}) => {
  await copySrcAndPasteToRoot(window);

  await expect(async () => {
    const dirOk = await stat(path.join(workspaceRoot, 'src copy'))
      .then((s) => s.isDirectory())
      .catch(() => false);
    expect(dirOk).toBe(true);
    // 子文件递归复制
    const aOk = await stat(path.join(workspaceRoot, 'src copy/a.ts'))
      .then(() => true)
      .catch(() => false);
    expect(aOk).toBe(true);
    const bOk = await stat(path.join(workspaceRoot, 'src copy/b.ts'))
      .then(() => true)
      .catch(() => false);
    expect(bOk).toBe(true);
  }).toPass({ timeout: 5_000 });
});

test('复制含相对符号链接的文件夹 → 副本链接文本不变,经副本链接写入不改原件', async ({
  window,
  workspaceRoot,
}) => {
  const src = path.join(workspaceRoot, 'src');
  await mkdir(path.join(src, 'v2'));
  await writeFile(path.join(src, 'v2/config'), 'ORIGINAL');
  await symlink('v2', path.join(src, 'current'));
  await symlink('v2/config', path.join(src, 'cfg'));

  await copySrcAndPasteToRoot(window);

  const copy = path.join(workspaceRoot, 'src copy');
  await expect(async () => {
    expect(await readlink(path.join(copy, 'current'))).toBe('v2');
    expect(await readlink(path.join(copy, 'cfg'))).toBe('v2/config');
  }).toPass({ timeout: 5_000 });
  await writeFile(path.join(copy, 'cfg'), 'EDITED');
  expect(await readFile(path.join(copy, 'v2/config'), 'utf8')).toBe('EDITED');
  expect(await readFile(path.join(src, 'v2/config'), 'utf8')).toBe('ORIGINAL');
});
