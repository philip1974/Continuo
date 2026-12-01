// 能打开的非 UTF-8 大文件都能保存:写入上限按编码后的字节(与读取上限同为 64 MiB 磁盘字节)。UTF-16 LE 的中文 46 MB(UTF-8 下
// 约 68.5 MB,超过 64 MiB)此前能开不能存,提示 zod 中文原文。BDD: src/__tests__/editor-text-encoding/(第一百三十二轮 B 组)
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

const LINES = 230_000;
const LINE = `${'中'.repeat(99)}\n`;
// BOM + 每行 100 个 UTF-16 code unit
const SIZE = 2 + LINES * LINE.length * 2;

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui434-big-ws-'));
    writeFileSync(path.join(root, 'big16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(LINE.repeat(LINES), 'utf16le')]));
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

test('UTF-16 LE 中文 46 MB(UTF-8 超过 64 MiB):打开、编辑、⌘S 保存成功', async ({ window, workspaceRoot }) => {
  test.setTimeout(180_000);
  expect(Buffer.byteLength(LINE.repeat(LINES), 'utf8')).toBeGreaterThan(64 * 1024 * 1024);
  const file = path.join(workspaceRoot, 'big16.txt');
  expect(statSync(file).size).toBe(SIZE);
  await openWorkspaceFile(window, ['big16.txt']);
  const editor = window.locator('.cm-content').first();
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await editor.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.insertText('X');
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => statSync(file).size, { timeout: 60_000 }).toBe(SIZE + 2);
  await expect(window.getByText(/超过上限|exceeds|Save failed|保存失败|저장 실패/)).toHaveCount(0);
});
