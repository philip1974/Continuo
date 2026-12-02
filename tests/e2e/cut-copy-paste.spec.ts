// 右键菜单 cut/copy/paste:in-app clipboard,paste = move(cut)/copy(copy).
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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

// 第 144 轮:粘贴后的打开是隐式的(VSCode 打开二进制占位编辑器,无错误)。打不成文本的文件只选中:不弹「打开失败」,
// 也不弹编码选择器把焦点从树里抢走。
const OPEN_FAILED = /(打开失败|Failed to open|열기 실패)/;
for (const [name, bytes] of [
  ['data.bin', [0, 1, 2, 0, 255, 254, 0, 0, 7]],
  // GBK「你好世界」:像文本但不是 UTF-8(未知编码 → 用户主动打开时弹编码选择器)
  ['gbk.txt', [0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7]],
] as const) {
  test(`复制 ${name}(打不成文本)→ 粘贴到 src:选中并获焦,不弹「打开失败」、不弹编码选择器`, async ({ window, workspaceRoot }) => {
    await writeFile(path.join(workspaceRoot, name), Buffer.from(bytes));
    const src = window.locator(`[role=treeitem][title="${path.join(workspaceRoot, name)}"]`);
    await expect(src).toBeVisible({ timeout: 10_000 });
    await src.click({ button: 'right' });
    await window.getByRole('menuitem', { name: COPY }).click();
    await window.locator('text=src').first().click({ button: 'right' });
    await window.getByRole('menuitem', { name: PASTE }).click();

    const pastedRow = window.locator(`[role=treeitem][title="${path.join(workspaceRoot, 'src', name)}"]`);
    await expect(pastedRow).toBeVisible({ timeout: 10_000 });
    await expect(pastedRow).toHaveAttribute('aria-selected', 'true');
    await expect(pastedRow).toBeFocused();
    // 给打开尝试足够时间落地
    await window.waitForTimeout(800);
    await expect(window.locator('.toast').filter({ hasText: OPEN_FAILED })).toHaveCount(0);
    await expect(pastedRow).toBeFocused();
  });
}

// 第 144 轮:剪贴板换文件夹后保留(跨工作区粘贴);新树里没有源项 —— 是不是文件夹按粘贴结果本身判断(VSCode findClosest(firstTarget))。
test('在 A 文件夹复制文件夹 pkg → 换到 B 文件夹粘贴进 dst:选中 dst/pkg,不当文件打开(不弹「打开失败 pkg:不是文件」)', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await mkdir(path.join(workspaceRoot, 'pkg'));
  await writeFile(path.join(workspaceRoot, 'pkg', 'p.txt'), 'p\n');
  const pkgRow = window.locator(`[role=treeitem][title="${path.join(workspaceRoot, 'pkg')}"]`);
  await expect(pkgRow).toBeVisible({ timeout: 10_000 });
  await pkgRow.click({ button: 'right' });
  await window.getByRole('menuitem', { name: COPY }).click();

  const other = await mkdtemp(path.join(tmpdir(), 'continuo-e2e-ws2-'));
  try {
    await mkdir(path.join(other, 'dst'));
    await electronApp.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
    }, other);
    expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFolder'))).toBe(true);
    const dstRow = window.locator(`[role=treeitem][title="${path.join(other, 'dst')}"]`);
    await expect(dstRow).toBeVisible({ timeout: 15_000 });
    await dstRow.click({ button: 'right' });
    await window.getByRole('menuitem', { name: PASTE }).click();

    const pastedRow = window.locator(`[role=treeitem][title="${path.join(other, 'dst', 'pkg')}"]`);
    await expect(pastedRow).toBeVisible({ timeout: 10_000 });
    await expect(pastedRow).toHaveAttribute('aria-selected', 'true');
    expect(await readFile(path.join(other, 'dst', 'pkg', 'p.txt'), 'utf8')).toBe('p\n');
    await window.waitForTimeout(800);
    await expect(window.locator('.toast').filter({ hasText: OPEN_FAILED })).toHaveCount(0);
    expect(await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId())).not.toBe(path.join(other, 'dst', 'pkg'));
  } finally {
    await rm(other, { recursive: true, force: true });
  }
});
