// 行尾是文档属性(VSCode TextModel EOL):单行 / 空文件选 CRLF 生效(状态栏 CRLF、变脏、之后回车写 \r\n);CRLF 文件删光换行后仍是
// CRLF(不论是否切 tab 重挂);从 CRLF 文件复制,剪贴板按 \r\n 拼接(VSCode getPlainTextToCopy)。第二百九十轮 B 组。
// 冲突比较「你的版本」同样按文档行尾、磁盘一侧复制按其内容行尾(第 291 轮 A1)。
// BDD: src/__tests__/editor-crlf-line-endings/
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_UNSAVED_CHANGES_SELECTOR, editorTab, openWorkspaceFile } from './helpers/editor';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui944-eol-ws-'));
    writeFileSync(path.join(root, 'single.txt'), 'abc');
    writeFileSync(path.join(root, 'empty.txt'), '');
    writeFileSync(path.join(root, 'crlf.txt'), 'a\r\nb\r\n');
    writeFileSync(path.join(root, 'copy.txt'), 'a\r\nb\r\nc');
    writeFileSync(path.join(root, 'other.txt'), 'other\n');
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const eolItem = (window: Page) => window.locator('footer [data-statusbar-eol]');
const pick = (window: Page, id: string) => window.locator(`.wm-modal-content [data-encoding-pick="${id}"]`);
const bytesOf = (file: string) => [...readFileSync(file)];
const editor = (window: Page) => window.locator('.cm-content').first();

async function chooseCrlf(window: Page): Promise<void> {
  await eolItem(window).click();
  await pick(window, 'CRLF').click();
  await expect(eolItem(window)).toHaveText('CRLF');
}

for (const [name, initial, expected] of [
  ['单行 abc', 'abc', [0x61, 0x62, 0x63, 0x0d, 0x0a, 0x64]],
  ['空文件', '', [0x0d, 0x0a, 0x64]],
] as const) {
  test(`${name}:选 CRLF → 状态栏 CRLF、变脏;回车输入 d 保存写 \\r\\n`, async ({ window, workspaceRoot }) => {
    const file = path.join(workspaceRoot, initial === '' ? 'empty.txt' : 'single.txt');
    await openWorkspaceFile(window, [path.basename(file)]);
    await expect(eolItem(window)).toHaveText('LF');
    await editor(window).click();
    await window.keyboard.press('ControlOrMeta+End');
    await chooseCrlf(window);
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
    await window.keyboard.press('Enter');
    await window.keyboard.type('d');
    await window.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => bytesOf(file), { timeout: 5_000 }).toEqual([...expected]);
  });
}

for (const remount of [false, true]) {
  test(`CRLF 文件 ⌘A 输入 x:状态栏仍 CRLF;${remount ? '切走再切回后' : '不切 tab'}回车 y 保存写 78 0d 0a 79`, async ({
    window,
    workspaceRoot,
  }) => {
    const file = path.join(workspaceRoot, 'crlf.txt');
    await openWorkspaceFile(window, ['crlf.txt']);
    await expect(eolItem(window)).toHaveText('CRLF');
    await editor(window).click();
    await window.keyboard.press('ControlOrMeta+a');
    await window.keyboard.type('x');
    await expect(editor(window)).toHaveText('x');
    await expect(eolItem(window)).toHaveText('CRLF');
    if (remount) {
      await openWorkspaceFile(window, ['other.txt']);
      await expect(editor(window)).toContainText('other');
      await editorTab(window, /^crlf\.txt/).click();
      await expect(editor(window)).toHaveText('x');
      await expect(eolItem(window)).toHaveText('CRLF');
      await editor(window).click();
    }
    await window.keyboard.press('ControlOrMeta+End');
    await window.keyboard.press('Enter');
    await window.keyboard.type('y');
    await window.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => bytesOf(file), { timeout: 5_000 }).toEqual([0x78, 0x0d, 0x0a, 0x79]);
  });
}

// 第 291 轮 A1:冲突比较「你的版本」与编辑器同一文档(此前只按内容判定,回车写回 \n、复制得 LF);磁盘一侧复制按其内容行尾
test('单行 abc 选 CRLF 后冲突 → 比较:你的版本回车 d 复制得 \\r\\n、接受写 \\r\\n;磁盘一侧复制按 CRLF', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'single.txt');
  await openWorkspaceFile(window, ['single.txt']);
  await editor(window).click();
  await chooseCrlf(window);
  writeFileSync(file, 'p\r\nq');
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: /^(比较|Compare|비교)$/ }).click();
  const panel = window.locator('[data-conflict-diff-panel]');
  const mine = panel.locator('.cm-merge-b .cm-content');
  await expect(mine).toHaveText('abc', { timeout: 10_000 });
  const clipboardBytes = async () => [...Buffer.from(await electronApp.evaluate(({ clipboard }) => clipboard.readText()), 'utf8')];
  await mine.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.press('Enter');
  await window.keyboard.type('d');
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText('sentinel'));
  await window.keyboard.press('ControlOrMeta+a');
  await window.keyboard.press('ControlOrMeta+c');
  await expect.poll(clipboardBytes).toEqual([0x61, 0x62, 0x63, 0x0d, 0x0a, 0x64]);
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText('sentinel'));
  await panel.locator('.cm-merge-a .cm-content').click();
  await window.keyboard.press('ControlOrMeta+a');
  await window.keyboard.press('ControlOrMeta+c');
  await expect.poll(clipboardBytes).toEqual([0x70, 0x0d, 0x0a, 0x71]);
  await panel
    .getByRole('button', { name: /^(接受我的版本（覆盖磁盘）|Accept My Version \(Overwrite on Disk\)|내 버전 적용\(디스크 덮어쓰기\))$/ })
    .click();
  await expect.poll(() => bytesOf(file), { timeout: 5_000 }).toEqual([0x61, 0x62, 0x63, 0x0d, 0x0a, 0x64]);
});

test('从 CRLF 文件 ⌘A ⌘C:剪贴板是 61 0d 0a 62 0d 0a 63', async ({ electronApp, window }) => {
  await openWorkspaceFile(window, ['copy.txt']);
  await expect(eolItem(window)).toHaveText('CRLF');
  await electronApp.evaluate(({ clipboard }) => clipboard.writeText('sentinel'));
  await editor(window).click();
  await window.keyboard.press('ControlOrMeta+a');
  await window.keyboard.press('ControlOrMeta+c');
  await expect
    .poll(async () => [...Buffer.from(await electronApp.evaluate(({ clipboard }) => clipboard.readText()), 'utf8')])
    .toEqual([0x61, 0x0d, 0x0a, 0x62, 0x0d, 0x0a, 0x63]);
});
