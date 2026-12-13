// 格式化文档(⇧⌥F / Shift+Alt+F,BDD: src/__tests__/editor-language-commands/):jsonc / tsconfig.json 有尾逗号 → 照常格式化,
// 尾逗号原样保留(VSCode JSON 格式化用 jsonc-parser format,只按 token 排版,不因尾逗号拒绝,第五十轮审计 A3)。
import { writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

const editorText = (window: Page): Promise<string> =>
  window.evaluate(() =>
    Array.from(document.querySelectorAll('main .cm-content .cm-line'))
      .map((l) => l.textContent)
      .join('\n'),
  );

// 第 262 轮 B 组:几乎每行都改的格式化按细粒度多段修改套用(VSCode computeMoreMinimalEdits),发起组的光标、同一文件另一组的光标与
// 视口都留在原内容处;此前单段替换覆盖全文,组 1 光标跳到第 2 行、组 2 光标跳到文末且视口回到文首。
test('两组同一 JSON:组 1 格式化文档后两组光标仍在原内容行,组 2 视口不跳', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const lines = Array.from({ length: 300 }, (_, i) => `    "k${i}":${i}${i < 299 ? ',' : ''}`);
  writeFileSync(path.join(workspaceRoot, 'big.json'), `{\n${lines.join('\n')}\n}\n`);
  await openWorkspaceFile(window, ['big.json']);
  const groups = window.locator('[data-editor-panel-root]');
  const cm0 = groups.nth(0).locator('.cm-content');
  await expect(cm0).toContainText('"k0":0', { timeout: 10_000 });
  await cm0.click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  const gotoLine = async (n: number): Promise<void> => {
    await window.keyboard.press('Control+g');
    await window.keyboard.type(String(n));
    await window.keyboard.press('Enter');
  };
  type CmView = { state: { doc: { lineAt(pos: number): { number: number; text: string } }; selection: { main: { head: number } } } };
  const headLine = (i: number): Promise<string> =>
    groups
      .nth(i)
      .locator('.cm-content')
      .evaluate((el) => {
        const { state } = (el as unknown as { cmTile: { root: { view: CmView } } }).cmTile.root.view;
        const line = state.doc.lineAt(state.selection.main.head);
        return `${line.number}:${line.text}`;
      });
  const scrollTop = (i: number): Promise<number> => groups.nth(i).locator('.cm-scroller').evaluate((el) => el.scrollTop);
  // 组 2(新组,获焦)⌃G 150;组 1 ⌃G 20
  await gotoLine(150);
  await expect.poll(() => headLine(1)).toBe('150:    "k148":148,');
  await window.keyboard.press('ControlOrMeta+1');
  await gotoLine(20);
  await expect.poll(() => headLine(0)).toBe('20:    "k18":18,');
  await expect.poll(() => scrollTop(1)).toBeGreaterThan(0);
  const top1 = await scrollTop(1);
  await window.keyboard.press('Shift+Alt+KeyF');
  await expect.poll(() => headLine(0), { timeout: 5_000 }).toBe('20:    "k18": 18,');
  await expect.poll(() => headLine(1)).toBe('150:    "k148": 148,');
  expect(Math.abs((await scrollTop(1)) - top1)).toBeLessThan(40);
  await expect(groups.nth(1).locator('.cm-line', { hasText: '"k148": 148' })).toBeInViewport();
});

for (const name of ['tsconfig.json', 'settings.jsonc']) {
  test(`${name} 有尾逗号:格式化文档照常排版、尾逗号保留,保存后写盘`, async ({ window, workspaceRoot }) => {
    const file = path.join(workspaceRoot, name);
    writeFileSync(file, '{"compilerOptions":{"strict":true,"lib":["dom","es2022",],},// tail\n}\n');
    await openWorkspaceFile(window, [name]);
    const cm = window.locator('main .cm-content').first();
    await expect(cm).toBeVisible({ timeout: 10_000 });
    await cm.click();
    await window.keyboard.press('Shift+Alt+KeyF');
    // 原文没有缩进 → 缩进单位取编辑器默认(4 空格)
    const expected = [
      '{',
      '    "compilerOptions": {',
      '        "strict": true,',
      '        "lib": [',
      '            "dom",',
      '            "es2022",',
      '        ],',
      '    }, // tail',
      '}',
      '',
    ].join('\n');
    await expect.poll(() => editorText(window), { timeout: 5_000 }).toBe(expected);
    await window.keyboard.press('ControlOrMeta+KeyS');
    await expect.poll(() => readFile(file, 'utf8'), { timeout: 5_000 }).toBe(expected);
  });
}
