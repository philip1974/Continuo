// 外部改写后的提示(第八十八轮审计 B 组):
// 1. 自动保存遇外部修改冲突 → 提示;⌘S 覆盖后 tab 变干净,再冲突要再次提示(此前去重只在自动保存成功时清零,之后静默失败)。
//    BDD: src/__tests__/files-auto-save/(失败提示去重:tab 变干净后重置)
// 2. 干净 tab 的文件被外部写成 GBK → 提示一次(附「通过编码重新打开」),不再静默停在旧内容;编辑后保存弹「磁盘已更改」确认。
//    BDD: src/__tests__/external-sync-undecodable/;`.code-search`(搜索编辑器不支持编码)只提示、不附该按钮。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_UNSAVED_CHANGES_SELECTOR, openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';

const AUTOSAVE_FAILED = /Auto-save failed a\.ts|自动保存失败 a\.ts|자동 저장 실패 a\.ts/;
const OVERWRITE = /^(Overwrite|覆盖|덮어쓰기)$/;

const toast = (window: Page, text: RegExp) => window.locator('.toast__message', { hasText: text });

async function typeAtEnd(window: Page, text: string): Promise<void> {
  const cm = window.locator('.cm-content').first();
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type(text);
}

/** 关掉匹配的提示(验证下一次是新弹出的,而不是上一条还在)。 */
async function dismiss(window: Page, text: RegExp): Promise<void> {
  await window.locator('.toast', { has: toast(window, text) }).locator('.toast__dismiss').first().click();
  await expect(toast(window, text)).toHaveCount(0);
}

test('自动保存冲突 → ⌘S 覆盖 → 再冲突时再次提示', async ({ window, workspaceRoot }) => {
  await waitForTestHooks(window);
  await window.evaluate(async () => {
    await globalThis.__continuoTest!.setSettingValue('files.autoSave', 'afterDelay');
    await globalThis.__continuoTest!.setSettingValue('files.autoSaveDelay', 300);
  });
  const file = path.join(workspaceRoot, 'src/a.ts');
  await openWorkspaceFile(window, ['src', 'a.ts']);

  // 第一轮:改脏后外部改盘 → 自动保存冲突提示
  await typeAtEnd(window, '// one');
  writeFileSync(file, 'export const ext1 = 1;\n');
  await typeAtEnd(window, ' x');
  await expect(toast(window, AUTOSAVE_FAILED)).toHaveCount(1, { timeout: 10_000 });
  await dismiss(window, AUTOSAVE_FAILED);

  // ⌘S → 冲突框 → 覆盖:磁盘是我的版本,tab 干净
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: OVERWRITE }).click();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: 5_000 }).toContain('// one x');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toHaveCount(0, { timeout: 5_000 });

  // 第二轮:再改脏、外部再改 → 再次提示(此前静默,tab 一直脏、磁盘停在外部版本)
  await typeAtEnd(window, '// two');
  writeFileSync(file, 'export const ext2 = 2;\n');
  await typeAtEnd(window, ' y');
  await expect(toast(window, AUTOSAVE_FAILED)).toHaveCount(1, { timeout: 10_000 });
  expect(readFileSync(file, 'utf8')).toBe('export const ext2 = 2;\n');
});

test('干净 tab 被外部写成 GBK → 提示一次(附通过编码重新打开);编辑后保存弹磁盘已更改确认', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'src/b.ts');
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('export const b = 2;');

  const UNDECODABLE = /b\.ts.*(can no longer be read with the current encoding|无法按当前编码读取|현재 인코딩으로 읽을 수 없는)/;
  writeFileSync(file, iconv.encode('const 中文 = 1;\n', 'gbk'));
  await expect(toast(window, UNDECODABLE)).toHaveCount(1, { timeout: 10_000 });
  // 再改一次(仍解不了码)不叠加
  writeFileSync(file, iconv.encode('const 中文 = 2;\n', 'gbk'));
  await window.waitForTimeout(1_500);
  await expect(toast(window, UNDECODABLE)).toHaveCount(1);
  await expect(window.locator('.toast__count')).toHaveCount(0);

  // 编辑后保存:读盘按 tab 编码解不了码 = 磁盘已不是 tab 加载时的内容 → 同「磁盘已变」弹覆盖 / 比较 / 放弃确认(第 167 轮
  // 37d0d4f7 起;VSCode fileService.validateWriteFile 按 mtime / etag 判磁盘较新报 FILE_MODIFIED_SINCE,不解码磁盘内容),
  // 不写盘、不报打开语境的「请选择编码后打开」。取消后 tab 保持 dirty。
  await typeAtEnd(window, '// mine');
  await window.keyboard.press('ControlOrMeta+s');
  const conflict = window.getByRole('alertdialog', { name: /File changed on disk|文件已在磁盘上更改|디스크의 파일이 변경됨/ });
  await expect(conflict).toBeVisible({ timeout: 5_000 });
  await expect(toast(window, /choose an encoding to open it|请选择编码后打开|인코딩을 선택해 여세요/)).toHaveCount(0);
  expect([...readFileSync(file)]).toEqual([...iconv.encode('const 中文 = 2;\n', 'gbk')]);
  await conflict.getByRole('button', { name: /^(Cancel|取消|취소)$/ }).click();
  await expect(conflict).toHaveCount(0);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();

  // 提示上的「通过编码重新打开」→ 选 GBK(脏 tab 先确认放弃)→ 显示磁盘内容
  await window
    .locator('.toast', { has: toast(window, UNDECODABLE) })
    .getByRole('button', { name: /^(Reopen with Encoding|通过编码重新打开|인코딩하여 다시 열기)$/ })
    .click();
  await window.locator('.wm-modal-content [data-encoding-pick="gbk"]').click();
  await window
    .getByRole('button', { name: /^(Discard Changes and Reopen|放弃更改并重新打开|변경 내용 삭제 후 다시 열기)$/ })
    .click();
  await expect(window.locator('.cm-content').first()).toContainText('const 中文 = 2;', { timeout: 5_000 });
});

// 第八十九轮审计 A(BDD:src/__tests__/external-sync-undecodable/「提示按失败码 + tab 当前显示的内容合并」)
const UNDECODABLE_B = /b\.ts.*(can no longer be read with the current encoding|无法按当前编码读取|현재 인코딩으로 읽을 수 없는)/;
const BINARY_B = /b\.ts.*(binary content|二进制内容|바이너리)/;
const REOPEN_WITH_ENCODING = /^(Reopen with Encoding|通过编码重新打开|인코딩하여 다시 열기)$/;

async function openCleanB(window: Page, workspaceRoot: string): Promise<string> {
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('export const b = 2;');
  return path.join(workspaceRoot, 'src/b.ts');
}

test('先外部改成二进制(提示)、再改成 GBK → 换成附「通过编码重新打开」的提示', async ({ window, workspaceRoot }) => {
  const file = await openCleanB(window, workspaceRoot);
  writeFileSync(file, Buffer.from([0x00, 0x01, 0x02, 0x00, 0xff, 0x00, 0x10]));
  await expect(toast(window, BINARY_B)).toHaveCount(1, { timeout: 10_000 });
  writeFileSync(file, iconv.encode('const 中文 = 1;\n', 'gbk'));
  const notice = window.locator('.toast', { has: toast(window, UNDECODABLE_B) });
  await expect(notice).toHaveCount(1, { timeout: 10_000 });
  await expect(notice.getByRole('button', { name: REOPEN_WITH_ENCODING })).toBeVisible();
  await expect(toast(window, BINARY_B)).toHaveCount(0); // 同一文件只留最新一条
});

test('通过编码重新打开(GBK)后,外部再改成解不了码的内容 → 再提示', async ({ window, workspaceRoot }) => {
  const file = await openCleanB(window, workspaceRoot);
  writeFileSync(file, iconv.encode('const 中文 = 1;\n', 'gbk'));
  await window
    .locator('.toast', { has: toast(window, UNDECODABLE_B) })
    .getByRole('button', { name: REOPEN_WITH_ENCODING })
    .click({ timeout: 10_000 });
  await window.locator('.wm-modal-content [data-encoding-pick="gbk"]').click();
  await expect(window.locator('.cm-content').first()).toContainText('const 中文 = 1;', { timeout: 5_000 });
  await expect(toast(window, UNDECODABLE_B)).toHaveCount(0);
  writeFileSync(file, Buffer.concat([Buffer.from('const x = 1;\n'), Buffer.from([0xff, 0xff, 0x00, 0x81])]));
  await expect(toast(window, /b\.ts/)).toHaveCount(1, { timeout: 10_000 });
  await expect(window.locator('.cm-content').first()).toContainText('const 中文 = 1;');
});

test('解不了码的提示在文件恢复可读(tab 已刷新)后消失', async ({ window, workspaceRoot }) => {
  const file = await openCleanB(window, workspaceRoot);
  writeFileSync(file, iconv.encode('const 中文 = 1;\n', 'gbk'));
  await expect(toast(window, UNDECODABLE_B)).toHaveCount(1, { timeout: 10_000 });
  writeFileSync(file, 'export const restored = 3;\n');
  await expect(window.locator('.cm-content').first()).toContainText('restored', { timeout: 10_000 });
  await expect(toast(window, UNDECODABLE_B)).toHaveCount(0, { timeout: 2_000 });
});

// 第 262 轮 A1:搜索编辑器不支持编码(VSCode 同;「通过编码重新打开」对它不执行)→ 外部改坏只提示(可关闭),不附该按钮
test('.code-search 被外部写成 GBK → 提示一次,不附「通过编码重新打开」', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 's.code-search');
  writeFileSync(file, '# Query: needle\n\n');
  await window.getByRole('treeitem', { name: /^s\.code-search$/ }).click({ timeout: 10_000 });
  await expect(window.locator('[data-search-editor]').getByRole('textbox', { name: /^(搜索|Search|검색)$/ })).toHaveValue('needle', {
    timeout: 10_000,
  });
  writeFileSync(file, iconv.encode('# Query: 中文\n\n', 'gbk'));
  const UNDECODABLE_S = /s\.code-search.*(can no longer be read with the current encoding|无法按当前编码读取|현재 인코딩으로 읽을 수 없는)/;
  const notice = window.locator('.toast', { has: toast(window, UNDECODABLE_S) });
  await expect(notice).toHaveCount(1, { timeout: 10_000 });
  await expect(notice.getByRole('button', { name: REOPEN_WITH_ENCODING })).toHaveCount(0);
  await expect(notice.locator('.toast__dismiss')).toBeVisible();
});
