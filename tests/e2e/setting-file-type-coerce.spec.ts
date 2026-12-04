// user-settings.json 手改成字符串的布尔 / 数字值按设置项类型规整(VSCode editorOptions.ts boolean() / clampedInt):
// "false" 当关,"8" 当 8 —— 生效值与设置页显示一致。此前 "false" 当开(仍可滚过最后一行),"8" 被编辑器退回默认 4(设置页显示 8)。
// BDD: src/__tests__/settings-values/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  userDataDir: async ({}, use) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-ud-'));
    writeFileSync(
      path.join(dir, 'user-settings.json'),
      JSON.stringify({ 'editor.scrollBeyondLastLine': 'false', 'editor.tabSize': '8' }),
    );
    await use(dir);
    rmSync(dir, { recursive: true, force: true });
  },
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-ws-'));
    writeFileSync(path.join(root, 'long.txt'), Array.from({ length: 200 }, (_, i) => `row ${i + 1}`).join('\n'));
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

test('"false" / "8" 按布尔 / 数字生效:不能滚过最后一行,制表符按 8 列', async ({ window }) => {
  await openWorkspaceFile(window, ['long.txt']);
  const content = window.locator('.cm-content').first();
  await expect(content).toContainText('row 1');
  await expect.poll(() => content.evaluate((el) => getComputedStyle(el).tabSize)).toBe('8');
  const scroller = window.locator('.cm-scroller').first();
  const box = (await scroller.boundingBox())!;
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 40; i++) await window.mouse.wheel(0, 2000);
  await expect.poll(() => scroller.evaluate((s) => s.scrollHeight - s.clientHeight - s.scrollTop)).toBeLessThan(2);
  await expect(window.locator('.cm-line').last()).toHaveText('row 200');
  const fromBottom = await scroller.evaluate((s) => {
    const lines = s.querySelectorAll('.cm-line');
    return s.getBoundingClientRect().bottom - lines[lines.length - 1]!.getBoundingClientRect().bottom;
  });
  expect(fromBottom).toBeLessThan(40);
});
