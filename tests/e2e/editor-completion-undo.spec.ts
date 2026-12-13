// 接受补全前后断开撤销(VSCode SuggestController 前后 pushUndoStop;第九十八轮审计 B 组)。BDD: src/__tests__/editor-completion-undo/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

const cmContent = (window: Page): Locator => window.locator('main .cm-content');
const cmText = (window: Page): Promise<string> =>
  cmContent(window).evaluate(
    (el) => (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString(),
  );

test('⌃Space 接受 alphaBeta 后立刻输入 ( → ⌘Z 先撤 (,再 ⌘Z 撤补全回到 al', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'c.ts'), 'const alphaBeta = 1;\nal\n');
  await openWorkspaceFile(window, ['c.ts']);
  await expect(cmContent(window)).toBeVisible({ timeout: 10_000 });
  await cmContent(window).click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('End');
  await window.keyboard.press('Control+Space');
  await expect(window.locator('.cm-tooltip-autocomplete li').filter({ hasText: 'alphaBeta' }).first()).toBeVisible({ timeout: 10_000 });
  await window.waitForTimeout(150); // 补全列表 75ms interactionDelay 内回车不接受
  await window.keyboard.press('Enter');
  await expect.poll(() => cmText(window)).toBe('const alphaBeta = 1;\nalphaBeta\n');
  await window.keyboard.type('(');
  await expect.poll(() => cmText(window)).toBe('const alphaBeta = 1;\nalphaBeta()\n');
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => cmText(window)).toBe('const alphaBeta = 1;\nalphaBeta\n');
  await window.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => cmText(window)).toBe('const alphaBeta = 1;\nal\n');
});
