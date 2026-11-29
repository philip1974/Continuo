// Emmet(见 src/__tests__/editor-emmet/README.md):补全项回车展开、JSX className、CSS 缩写、默认 Tab 不展开、命令展开。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { COMMAND_LIST, commandPaletteInput, openCommandPalette } from './helpers/palette';

const EMMET_DETAIL = /(Emmet 缩写|Emmet Abbreviation|Emmet 약어)/;

const cmContent = (window: Page): Locator => window.locator('main .cm-content');

async function cmText(window: Page): Promise<string> {
  return cmContent(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view;
    return view.state.doc.toString();
  });
}

/** 把光标放到第 line 行(1 起)末尾。 */
async function cursorToLineEnd(window: Page, line: number): Promise<void> {
  await cmContent(window).evaluate((el, n) => {
    const view = (el as unknown as {
      cmTile: { root: { view: { state: { doc: { line(n: number): { to: number } } }; dispatch(spec: unknown): void; focus(): void } } };
    }).cmTile.root.view;
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.line(n).to } });
  }, line);
}

/** 补全列表刚更新后 CodeMirror 有 75ms 的 interactionDelay(期间回车不接受,照常换行):等过它再按。 */
async function acceptCompletion(window: Page): Promise<void> {
  await window.waitForTimeout(150);
  await window.keyboard.press('Enter');
}

/** 补全列表里的 Emmet 项(标题 = label)。 */
function emmetOption(window: Page, label: string): Locator {
  return window.locator('.cm-tooltip-autocomplete li').filter({ hasText: EMMET_DETAIL }).filter({ hasText: label });
}

async function openAndPlaceCursor(window: Page, workspaceRoot: string, name: string, content: string, line: number): Promise<void> {
  writeFileSync(path.join(workspaceRoot, name), content);
  await openWorkspaceFile(window, [name]);
  await expect(cmContent(window)).toBeVisible({ timeout: 10_000 });
  await cursorToLineEnd(window, line);
}

test('HTML 输入 `ul>li*3` → 补全列表出现 Emmet 项,回车展开成 ul + 三个 li', async ({ window, workspaceRoot }) => {
  await openAndPlaceCursor(window, workspaceRoot, 'index.html', '<body>\n\n</body>\n', 2);
  await window.keyboard.type('ul>li*3');
  await expect(emmetOption(window, 'ul>li*3')).toBeVisible({ timeout: 10_000 });
  await window.screenshot({ path: test.info().outputPath('emmet-html.png') });
  await acceptCompletion(window);
  await expect.poll(() => cmText(window)).toMatch(/^<body>\n<ul>\n\s+<li><\/li>\n\s+<li><\/li>\n\s+<li><\/li>\n<\/ul>\n<\/body>\n$/);
});

test('JSX(.tsx)`div.a` → className;CSS 规则体里 `m10` → margin: 10px;', async ({ window, workspaceRoot }) => {
  await openAndPlaceCursor(window, workspaceRoot, 'App.tsx', 'export const A = () => (\n  <section>\n    \n  </section>\n);\n', 3);
  await window.keyboard.type('div.a');
  await expect(emmetOption(window, 'div.a')).toBeVisible({ timeout: 10_000 });
  await acceptCompletion(window);
  await expect.poll(() => cmText(window)).toContain('    <div className="a"></div>\n');

  await openAndPlaceCursor(window, workspaceRoot, 'style.css', 'a {\n  \n}\n', 2);
  await window.keyboard.type('m10');
  await expect(emmetOption(window, 'margin: 10px;')).toBeVisible({ timeout: 10_000 });
  await acceptCompletion(window);
  await expect.poll(() => cmText(window)).toBe('a {\n  margin: 10px;\n}\n');
});

test('默认 Tab 不展开(照常缩进);命令「Emmet: 展开缩写」展开光标前的缩写', async ({ window, workspaceRoot }) => {
  await openAndPlaceCursor(window, workspaceRoot, 'page.html', '<div>\n\n</div>\n', 2);
  await window.keyboard.type('ul>li');
  await expect(emmetOption(window, 'ul>li')).toBeVisible({ timeout: 10_000 });
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-tooltip-autocomplete')).toHaveCount(0);
  await window.keyboard.press('Tab');
  await expect.poll(() => cmText(window)).toMatch(/^<div>\n\s+ul>li\n<\/div>\n$/);

  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Emmet: Expand Abbreviation');
  const option = window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ hasText: /(Emmet: 展开缩写|Emmet: Expand Abbreviation|Emmet: 약어 펼치기)/ });
  await expect(option).toHaveCount(1);
  await option.click();
  await expect.poll(() => cmText(window)).toMatch(/^<div>\n\s+<ul>\n\s+<li><\/li>\n\s+<\/ul>\n<\/div>\n$/);
  await expect(cmContent(window)).toBeFocused();
});
