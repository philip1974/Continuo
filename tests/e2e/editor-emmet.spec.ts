// Emmet(见 src/__tests__/editor-emmet/README.md):补全项回车展开、JSX className、CSS 缩写、默认 Tab 不展开、命令展开。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { COMMAND_LIST, commandPaletteInput, openCommandPalette } from './helpers/palette';
import { waitForTestHooks } from './helpers/app-ready';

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
  // 详情预览保留行首 tab(第 172 轮 B 组 2:曾随 .cm-completionInfo 的 pre-line 合并成无缩进;VSCode `.docs { white-space: pre-wrap }`)
  const info = window.locator('.cm-tooltip.cm-completionInfo');
  await expect(info).toContainText('<ul>', { timeout: 5_000 });
  expect(await info.evaluate((el) => (el as HTMLElement).innerText)).toContain('<ul>\n\t<li></li>\n\t<li></li>');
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

// 第 210 轮 B 组 1:Emmet 项每键重查时 CodeMirror 把列表停用约 100ms,期间回车换行而不接受。VSCode 输入时同步更新,回车始终接受。
test('列表开着时继续输入后回车即接受:CSS `col` → `or` 立即回车得 color;HTML `ul` → `>l` 得 ul>l 展开', async ({ window, workspaceRoot }) => {
  await openAndPlaceCursor(window, workspaceRoot, 'live.css', 'a {\n  \n}\n', 2);
  await window.keyboard.type('col');
  await expect(window.locator('.cm-tooltip-autocomplete li').filter({ hasText: /^color/ }).first()).toBeVisible({ timeout: 10_000 });
  await window.waitForTimeout(150); // 列表弹出后 75ms(interactionDelay)才接受
  await window.keyboard.type('or');
  await window.keyboard.press('Enter');
  await expect.poll(() => cmText(window)).toBe('a {\n  color: \n}\n');

  await openAndPlaceCursor(window, workspaceRoot, 'live.html', '<body>\n\n</body>\n', 2);
  await window.keyboard.type('ul');
  await expect(emmetOption(window, 'ul')).toBeVisible({ timeout: 10_000 });
  await window.waitForTimeout(150);
  await window.keyboard.type('>l');
  // html 正文里 html 自带补全源每键仍重查(返回空),重查延迟 10ms(VSCode quickSuggestionsDelay)期间列表停用(README 刻意差异);
  // 50ms 远短于人手两次按键的间隔(修复前停用约 100ms)
  await window.waitForTimeout(50);
  await window.keyboard.press('Enter');
  await expect.poll(() => cmText(window)).toMatch(/^<body>\n<ul>\n\s+<l><\/l>\n<\/ul>\n<\/body>\n$/);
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

/** 在各行(1 起)末尾放一个光标(最后一个为主光标),返回前先聚焦编辑器。 */
async function cursorsAtLineEnds(window: Page, lines: number[]): Promise<void> {
  await cmContent(window).evaluate((el, ns) => {
    type Sel = { cursor(pos: number): unknown; create(ranges: unknown[], main: number): unknown };
    const view = (el as unknown as {
      cmTile: {
        root: {
          view: {
            state: { doc: { line(n: number): { to: number } }; selection: { constructor: Sel } };
            dispatch(spec: unknown): void;
            focus(): void;
          };
        };
      };
    }).cmTile.root.view;
    const S = view.state.selection.constructor;
    view.focus();
    view.dispatch({ selection: S.create(ns.map((n) => S.cursor(view.state.doc.line(n).to)), ns.length - 1) });
  }, lines);
}

/** 各光标 / 选区的 [from, to]。 */
function cmRanges(window: Page): Promise<number[][]> {
  return cmContent(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: { state: { selection: { ranges: { from: number; to: number }[] } } } } } })
      .cmTile.root.view;
    return view.state.selection.ranges.map((r) => [r.from, r.to]);
  });
}

test('多光标:回车接受补全、命令、Tab 都在每个光标处展开(VSCode 逐个选区展开)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'multi.html'), '<div>\n\n\n</div>\n');
  await openWorkspaceFile(window, ['multi.html']);
  await expect(cmContent(window)).toBeVisible({ timeout: 10_000 });
  await cursorsAtLineEnds(window, [2, 3]);
  await window.keyboard.type('span.a');
  await expect(emmetOption(window, 'span.a')).toBeVisible({ timeout: 10_000 });
  await acceptCompletion(window);
  await expect.poll(() => cmText(window)).toBe('<div>\n<span class="a"></span>\n<span class="a"></span>\n</div>\n');
  // 两个光标都留下,各在自己的 span 里
  const inner = '<div>\n<span class="a">'.length;
  expect(await cmRanges(window)).toEqual([
    [inner, inner],
    [inner + '</span>\n<span class="a">'.length, inner + '</span>\n<span class="a">'.length],
  ]);

  writeFileSync(path.join(workspaceRoot, 'cmd.html'), '<div>\nul>li\np\n</div>\n');
  await openWorkspaceFile(window, ['cmd.html']);
  await expect(cmContent(window)).toContainText('ul>li');
  await cursorsAtLineEnds(window, [2, 3]);
  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Emmet: Expand Abbreviation');
  await window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ hasText: /(Emmet: 展开缩写|Emmet: Expand Abbreviation|Emmet: 약어 펼치기)/ })
    .click();
  await expect.poll(() => cmText(window)).toMatch(/^<div>\n<ul>\n\s+<li><\/li>\n<\/ul>\n<p><\/p>\n<\/div>\n$/);

  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('emmet.triggerExpansionOnTab', true));
  writeFileSync(path.join(workspaceRoot, 'tab.html'), '<div>\nem\nem\n</div>\n');
  await openWorkspaceFile(window, ['tab.html']);
  await expect(cmContent(window)).toContainText('em');
  await cursorsAtLineEnds(window, [2, 3]);
  await window.keyboard.press('Tab');
  await expect.poll(() => cmText(window)).toBe('<div>\n<em></em>\n<em></em>\n</div>\n');
  expect(await cmRanges(window)).toHaveLength(2);
});

test('单元素缩写 Tab 展开后,再按 Tab 跳到展开结果末尾、退出片段,不缩进(VSCode 隐式最终跳转位)', async ({ window, workspaceRoot }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('emmet.triggerExpansionOnTab', true));
  writeFileSync(path.join(workspaceRoot, 'one.html'), '<div>\ndiv\n</div>\n');
  await openWorkspaceFile(window, ['one.html']);
  await expect(cmContent(window)).toContainText('div');
  await cursorsAtLineEnds(window, [2]);
  await window.keyboard.press('Tab');
  await expect.poll(() => cmText(window)).toBe('<div>\n<div></div>\n</div>\n');
  expect(await cmRanges(window)).toEqual([['<div>\n<div>'.length, '<div>\n<div>'.length]]);
  await window.keyboard.press('Tab');
  await expect.poll(() => cmRanges(window)).toEqual([['<div>\n<div></div>'.length, '<div>\n<div></div>'.length]]);
  expect(await cmText(window)).toBe('<div>\n<div></div>\n</div>\n');
});
