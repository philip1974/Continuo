// 混合换行 / 只含 CR 的文件:改一个字再撤销回原样 → 不显示未保存,⌘S 不把磁盘改写成统一行尾;改了保存 → 按多数统一(VSCode)。
// BDD: src/__tests__/editor-crlf-line-endings/
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_UNSAVED_CHANGES_SELECTOR, openWorkspaceFile } from './helpers/editor';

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
