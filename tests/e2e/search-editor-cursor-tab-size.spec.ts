// 搜索编辑器结果区跟随 editor.cursorStyle / cursorWidth / cursorBlinking 与 editor.tabSize(VSCode 搜索编辑器结果区是完整代码编辑器,
// editor.* 生效):点结果行光标 2px(此前 CodeMirror 默认 1px);改 cursorWidth 5 → 5px;改 block → 块状光标;改 tabSize 2 → 制表符按 2 列。
// BDD: src/__tests__/search-editor/、src/__tests__/editor-cursor-options/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { openTreeItem } from './helpers/explorer';
import { waitForTestHooks } from './helpers/app-ready';

const SE = '[data-search-editor]';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui858-se-ws-'));
    const results = ['# Query: qzxj', '', '1 result - 1 file', '', 'a.txt:', '  1: \tqzxj', ''].join('\n');
    writeFileSync(path.join(root, 's.code-search'), results);
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

test('结果区光标跟随 editor.cursorWidth / cursorStyle,制表符宽度跟随 editor.tabSize', async ({ window }) => {
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await openTreeItem(window, /^s\.code-search$/);
  const line = window.locator(`${SE} .cm-line`, { hasText: 'qzxj' }).last();
  await expect(line).toBeVisible({ timeout: 10_000 });
  await waitForTestHooks(window);

  // 制表符宽度:默认 4 → 改 2(不重开)
  const content = window.locator(`${SE} .cm-content`);
  const tabSize = () => content.evaluate((el) => getComputedStyle(el).tabSize);
  await expect.poll(tabSize).toBe('4');
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.tabSize', 2));
  await expect.poll(tabSize).toBe('2');

  await line.click();
  const cursor = window.locator(`${SE} .cm-cursor-primary`).first();
  await expect(cursor).toBeVisible();
  const leftWidth = () => cursor.evaluate((el) => getComputedStyle(el).borderLeftWidth);
  await expect.poll(leftWidth).toBe('2px');
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.cursorWidth', 5));
  await expect.poll(leftWidth).toBe('5px');
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.cursorStyle', 'block'));
  const block = window.locator(`${SE} .cm-blockCursor-primary`);
  await expect(block).toBeVisible();
  await expect.poll(() => block.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await expect.poll(() => cursor.evaluate((el) => getComputedStyle(el).borderLeftStyle)).toBe('none');
});
