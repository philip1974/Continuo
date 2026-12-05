// 多光标接受语言片段补全:各光标处都展开、跳转位同步(VSCode SnippetSession;第 309 轮 B 组)。BDD: src/__tests__/editor-snippet-multicursor/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

const cmContent = (window: Page): Locator => window.locator('main .cm-content');

interface CmView {
  state: { doc: { toString(): string }; selection: { ranges: readonly { from: number; to: number }[] } };
}
const cmState = (window: Page): Promise<{ text: string; cursors: number[] }> =>
  cmContent(window).evaluate((el) => {
    const { state } = (el as unknown as { cmTile: { root: { view: CmView } } }).cmTile.root.view;
    return { text: state.doc.toString(), cursors: state.selection.ranges.map((r) => r.from) };
  });

async function openAt(window: Page, workspaceRoot: string, doc: string): Promise<void> {
  writeFileSync(path.join(workspaceRoot, 'm.js'), doc);
  await openWorkspaceFile(window, ['m.js']);
  await expect(cmContent(window)).toBeVisible({ timeout: 10_000 });
  await cmContent(window).click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press('ArrowDown');
}

async function acceptWhile(window: Page): Promise<void> {
  await window.keyboard.type('whi');
  await expect(window.locator('.cm-tooltip-autocomplete li[aria-selected]').filter({ hasText: 'while' })).toBeVisible({
    timeout: 10_000,
  });
  await window.waitForTimeout(150); // 补全列表 75ms interactionDelay 内回车不接受
  await window.keyboard.press('Enter');
}

test('两处 whi 接受 while → 两处都展开、两个光标在条件处;Tab 后两处循环体同步输入', async ({ window, workspaceRoot }) => {
  await openAt(window, workspaceRoot, 'const alphaBeta = 1;\n\n\n');
  await window.keyboard.press('Alt+Meta+ArrowDown'); // ⌥⌘↓ 下方加光标
  await expect.poll(async () => (await cmState(window)).cursors.length).toBe(2);
  await acceptWhile(window);
  await expect.poll(async () => (await cmState(window)).text).toMatch(/^const alphaBeta = 1;\nwhile \(\) \{\n *\n\}\nwhile \(\) \{\n *\n\}\n$/);
  const { text, cursors } = await cmState(window);
  const first = text.indexOf('while (') + 'while ('.length;
  const second = text.indexOf('while (', first) + 'while ('.length;
  expect(cursors).toEqual([first, second]);
  await window.keyboard.type('ok');
  await window.keyboard.press('Tab');
  await window.keyboard.type('x');
  await expect.poll(async () => (await cmState(window)).text).toMatch(/^const alphaBeta = 1;\nwhile \(ok\) \{\n +x\n\}\nwhile \(ok\) \{\n +x\n\}\n$/);
});

test('单光标接受 while 不变:展开一处,Tab 到循环体', async ({ window, workspaceRoot }) => {
  await openAt(window, workspaceRoot, 'const alphaBeta = 1;\n\n');
  await acceptWhile(window);
  await expect.poll(async () => (await cmState(window)).text).toMatch(/^const alphaBeta = 1;\nwhile \(\) \{\n *\n\}\n$/);
  expect((await cmState(window)).cursors).toHaveLength(1);
  await window.keyboard.type('ok');
  await window.keyboard.press('Tab');
  await window.keyboard.type('x');
  await expect.poll(async () => (await cmState(window)).text).toMatch(/^const alphaBeta = 1;\nwhile \(ok\) \{\n +x\n\}\n$/);
});
