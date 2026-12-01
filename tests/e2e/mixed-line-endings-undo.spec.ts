// 混合换行 / 只含 CR 的文件:改一个字再撤销回原样 → 不显示未保存,⌘S 不把磁盘改写成统一行尾;改了保存 → 按多数统一(VSCode)。
// BDD: src/__tests__/editor-crlf-line-endings/
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_UNSAVED_CHANGES_SELECTOR, editorTab, openWorkspaceFile } from './helpers/editor';

// 第一百三十三轮:混合换行原文此前只记在挂载的编辑器实例上 —— 改后切 tab 再切回,撤销回原样仍脏、⌘S 把整篇改写成统一行尾;
// 撤销回原文后切走再切回,重做无效(缓存的撤销历史被丢弃)。VSCode model 不随编辑器切换销毁。
test('混合换行:改后切 tab 再切回,撤销回原样不脏、⌘S 不改写磁盘;撤销回原文后切走再切回仍能重做', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  const original = 'a\r\nb\nc\r\n';
  await writeFile(file, original);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const editor = window.locator('.cm-content').first();
  await expect(editor).toBeVisible();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press('End');
  await window.keyboard.type('X');
  const dirty = window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR);
  await expect(dirty.first()).toBeVisible();

  const switchAwayAndBack = async (): Promise<void> => {
    await openWorkspaceFile(window, ['src', 'b.ts']);
    await expect(editor).toContainText('export const b');
    await editorTab(window, /^a\.ts/).click();
    await expect(editor).not.toContainText('export const b');
    await editor.focus();
  };

  await switchAwayAndBack();
  await expect(editor).toContainText('aX');
  await window.keyboard.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('aX');
  await expect(dirty).toHaveCount(0);
  await window.keyboard.press('ControlOrMeta+s');
  // 留出写盘时间:修复前这里会把整篇写成 CRLF
  await window.waitForTimeout(800);
  expect(await readFile(file, 'latin1')).toBe(original);

  // 撤销回原文后切走再切回:重做回到修改
  await window.keyboard.type('X');
  await expect(dirty.first()).toBeVisible();
  await window.keyboard.press('ControlOrMeta+z');
  await expect(dirty).toHaveCount(0);
  await switchAwayAndBack();
  await window.keyboard.press('ControlOrMeta+Shift+z');
  await expect(editor).toContainText('aX');
  await expect(dirty.first()).toBeVisible();
});

// 第一百三十四轮:后台 tab 被外部重载后切回,撤销重载此前写回加载时的混合原文(挂着时同操作得统一行尾)。VSCode 重载是一步编辑
//(ModelService.updateModel),撤销回来是统一行尾的旧行。
test('混合换行:后台 tab 被外部重载后切回,撤销重载按统一行尾(同挂着时),不写回旧的混合原文', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'src/a.ts');
  await writeFile(file, 'a\r\nb\nc\r\n');
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const editor = window.locator('.cm-content').first();
  await expect(editor).toContainText('a');
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await expect(editor).toContainText('export const b');
  await writeFile(file, 'x\r\ny\r\nz\r\n');
  // 等后台 tab 重载落地(切回时已是新内容)
  await window.waitForTimeout(1500);
  await editorTab(window, /^a\.ts/).click();
  await expect(editor).toContainText('xyz');
  await editor.focus();
  await window.keyboard.press('ControlOrMeta+z');
  await expect(editor).toContainText('abc');
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(file, 'latin1'), { timeout: 5_000 }).toBe('a\r\nb\r\nc\r\n');
});

for (const [name, original, edited] of [
  ['混合换行(CRLF 占多数)', 'a\r\nb\r\nc\nd\r\n', 'aX\r\nb\r\nc\r\nd\r\n'],
  ['只含 CR', 'a\rb\rc', 'aX\r\nb\r\nc'],
] as const) {
  test(`${name}:撤销回原样不脏、⌘S 不改写磁盘;编辑后保存按多数统一行尾`, async ({ window, workspaceRoot }) => {
    const file = path.join(workspaceRoot, 'src/a.ts');
    await writeFile(file, original);
    await openWorkspaceFile(window, ['src', 'a.ts']);
    const editor = window.locator('.cm-content').first();
    await expect(editor).toBeVisible();
    await editor.click();
    await window.keyboard.press('ControlOrMeta+Home');
    await window.keyboard.press('End');
    await window.keyboard.type('X');
    const dirty = window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR);
    await expect(dirty.first()).toBeVisible();
    await window.keyboard.press('ControlOrMeta+z');
    await expect(dirty).toHaveCount(0);
    await window.keyboard.press('ControlOrMeta+s');
    // 留出写盘时间:修复前这里会把整篇写成 LF
    await window.waitForTimeout(800);
    expect(await readFile(file, 'latin1')).toBe(original);

    await window.keyboard.type('X');
    await window.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => readFile(file, 'latin1'), { timeout: 5_000 }).toBe(edited);
  });
}
