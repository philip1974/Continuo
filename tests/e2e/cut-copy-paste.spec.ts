// 右键菜单 cut/copy/paste:in-app clipboard,paste = move(cut)/copy(copy).
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { editorTab } from './helpers/editor';

const COPY = /^(复制|Copy|복사)$/;
const PASTE = /^(粘贴|Paste|붙여넣기)$/;

test('右键 README.md → 复制 → 右键 src → 粘贴 → src/README.md 出现 + 原文件保留', async ({
  window,
  workspaceRoot,
}) => {
  // 复制 README.md 到 in-app clipboard
  await window.locator('text=README.md').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: COPY }).click();

  // 展开 src(单击文件夹 expand)
  await window.locator('text=src').first().click();

  // 右键 src → 粘贴
  await window.locator('text=src').first().click({ button: 'right' });
  // 「粘贴」item 仅在 hasClipboard=true 时显示
  await window.getByRole('menuitem', { name: PASTE }).click();

  // src/README.md 落盘
  await expect(async () => {
    await stat(path.join(workspaceRoot, 'src/README.md'));
  }).toPass({ timeout: 5_000 });

  // 原 README.md 仍在
  const orig = await stat(path.join(workspaceRoot, 'README.md'))
    .then(() => true)
    .catch(() => false);
  expect(orig).toBe(true);
});

test('复制 a.ts → 粘贴到 src 自身 → 生成 copy 后缀副本', async ({
  window,
  workspaceRoot,
}) => {
  // 展开 src 后复制 a.ts
  await window.locator('text=src').first().click();
  await window.locator('text=a.ts').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: COPY }).click();

  // 粘贴到 src 目录自身(父=src)→ 自动 ' copy' 后缀
  await window.locator('text=src').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: PASTE }).click();

  // src/a copy.ts 或类似带 ' copy' 后缀的文件出现
  await expect(async () => {
    const { readdirSync } = await import('node:fs');
    const files = readdirSync(path.join(workspaceRoot, 'src'));
    const hasCopy = files.some(
      (f) => f.includes('a') && f !== 'a.ts' && f.endsWith('.ts'),
    );
    expect(hasCopy).toBe(true);
  }).toPass({ timeout: 5_000 });

  // 原 a.ts 仍在(copy 不动原文件)
  const orig = await stat(path.join(workspaceRoot, 'src/a.ts'))
    .then(() => true)
    .catch(() => false);
  expect(orig).toBe(true);
});

// 第 143 轮:照 VSCode pasteFileHandler —— 粘贴后展开父目录、选中第一个粘贴结果;只粘贴了一个文件 → 常驻打开、焦点留在树。
test('复制 README.md → 右键折叠的 src → 粘贴:src 展开,src/README.md 选中并获焦,以常驻方式打开', async ({
  window,
  workspaceRoot,
}) => {
  const pasted = path.join(workspaceRoot, 'src', 'README.md');
  await window.locator('text=README.md').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: COPY }).click();
  await window.locator('text=src').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: PASTE }).click();

  const pastedRow = window.locator(`[role=treeitem][title="${pasted}"]`);
  await expect(pastedRow).toBeVisible({ timeout: 10_000 });
  await expect(pastedRow).toHaveAttribute('aria-selected', 'true');
  await expect(pastedRow).toBeFocused();
  const tab = editorTab(window, /README\.md/);
  await expect(tab).toBeVisible({ timeout: 10_000 });
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(tab.locator('[data-preview="true"]')).toHaveCount(0);
  expect(await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId())).toBe(pasted);
  // 焦点没有进编辑器
  await expect(pastedRow).toBeFocused();
});

test('剪切 README.md → 右键折叠的 src → 粘贴:src 展开,移入的 src/README.md 选中并打开', async ({ window, workspaceRoot }) => {
  const moved = path.join(workspaceRoot, 'src', 'README.md');
  await window.locator('text=README.md').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: /^(剪切|Cut|잘라내기)$/ }).click();
  await window.locator('text=src').first().click({ button: 'right' });
  await window.getByRole('menuitem', { name: PASTE }).click();
  const movedRow = window.locator(`[role=treeitem][title="${moved}"]`);
  await expect(movedRow).toBeVisible({ timeout: 10_000 });
  await expect(movedRow).toHaveAttribute('aria-selected', 'true');
  await expect(editorTab(window, /README\.md/)).toBeVisible({ timeout: 10_000 });
  expect(await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId())).toBe(moved);
});
