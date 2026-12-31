// 搜索编辑器结果区(第 266 轮):
// - 「查看: 将组移到新窗口」后在子窗点结果第 7 行 → 光标在第 7 行、结果区获焦(此前结果视图仍按主窗文档取选区:落到别的行、
//   无获焦态,Enter / F4 / 复制基于错误选区)。BDD: src/__tests__/search-editor/、src/__tests__/editor-popout-root/
// - 子窗命令面板执行「Focus Next Search Result」→ 主窗打开首个匹配(第 331 轮 A1)。
// - 切界面语言 → 结果区名称与 ⌘F 查找面板文案换成新语言(此前创建时定死)。
// - 光标在词上 → 高亮该词的出现处(VSCode 结果编辑器带 WordHighlighterContribution;此前无)。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openTreeItem } from './helpers/explorer';
import { waitForTestHooks } from './helpers/app-ready';
import { openWorkspaceFile } from './helpers/editor';
import { COMMAND_SEARCH } from './helpers/palette';
import { ko } from '../../electron/shared/i18n-locales/ko';

const SE = '[data-search-editor]';
const MOVE_GROUP = 'workbench.action.moveEditorGroupToNewWindow';

const RESULTS = [
  '# Query: qzxj',
  '',
  '6 results - 1 file',
  '',
  'a.txt:',
  ...Array.from({ length: 6 }, (_, i) => `  ${i + 1}: qzxj foo${i + 1} qzxj`),
  '',
].join('\n');

type CmView = {
  state: { doc: { lineAt(pos: number): { number: number } }; selection: { main: { head: number } } };
  hasFocus: boolean;
};

/** 结果视图的光标行与获焦态。 */
const probe = (content: Locator): Promise<{ line: number; hasFocus: boolean }> =>
  content.evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: CmView } } }).cmTile.root.view;
    return { line: view.state.doc.lineAt(view.state.selection.main.head).number, hasFocus: view.hasFocus };
  });

async function openResults(window: Page, workspaceRoot: string): Promise<void> {
  writeFileSync(path.join(workspaceRoot, 's.code-search'), RESULTS);
  await openTreeItem(window, /^s\.code-search$/);
  await expect(window.locator(`${SE} .cm-line`, { hasText: 'foo6' })).toBeVisible({ timeout: 10_000 });
  await waitForTestHooks(window);
}

test('将组移到新窗口后,子窗点结果第 7 行 → 光标在第 7 行并获焦', async ({ electronApp: app, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await openResults(window, workspaceRoot);
  await window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), MOVE_GROUP);
  await expect.poll(() => app.windows().length, { timeout: 10_000 }).toBe(2);
  const child = app.windows().find((w) => w !== window)!;
  await expect(child.locator('[data-testid=popout-host]')).toBeVisible({ timeout: 10_000 });
  const cdp = await child.context().newCDPSession(child);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });

  // 结果区第 7 行 = 「  4: qzxj foo4 qzxj」(# Query 头部不在结果区)
  const content = child.locator(`${SE} .cm-content`);
  await child.locator(`${SE} .cm-line`, { hasText: 'foo4 ' }).click();
  await expect.poll(() => probe(content)).toEqual({ line: 7, hasFocus: true });
  await expect(child.locator(`${SE} .cm-editor`)).toHaveClass(/cm-focused/);

  // 第 330 轮 B2:子窗里 F4 / ⇧F4 跳到下一个 / 上一个命中(子窗分发;此前无反应)。行尾 → 下一个命中在下一行
  await child.keyboard.press('End');
  await child.keyboard.press('F4');
  await expect.poll(() => probe(content)).toEqual({ line: 8, hasFocus: true });
  await child.keyboard.press('Shift+F4');
  await expect.poll(() => probe(content)).toEqual({ line: 7, hasFocus: true });
});

// 第 331 轮 A1:子窗命令面板执行「Focus Next Search Result」→ 同 VSCode 在主窗露出搜索视图并打开下一个匹配(子窗里只限热键分发
// 才「不是搜索编辑器 → 无操作」;此前不在分发中也因获焦子窗而无操作)
test('子窗命令面板执行「Focus Next Search Result」→ 主窗打开首个匹配', async ({ electronApp: app, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  writeFileSync(path.join(workspaceRoot, 'src', 'f4.ts'), 'f4one qzxf4needle\nf4two qzxf4needle\n');
  await waitForTestHooks(window);
  // 先让主窗获得焦点再按快捷键(同 search-heavy-user 的 openSearch):负载高时窗口尚未获焦,⇧⌘F 落空
  await window.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await input.fill('qzxf4needle');
  await expect(window.locator('[data-testid=search-panel] [data-search-status]')).toHaveText(
    /(1 个文件中有 2 个结果|2 results in 1 file|파일 1개에서 결과 2개)/,
    { timeout: 10_000 },
  );
  // 打开 a.ts:活动组 = 编辑器组,移到新窗口的是它
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await window.evaluate((id) => globalThis.__continuoTest!.executeCommand(id), MOVE_GROUP);
  await expect.poll(() => app.windows().length, { timeout: 10_000 }).toBe(2);
  const child = app.windows().find((w) => w !== window)!;
  await expect(child.locator('[data-testid=popout-host]')).toBeVisible({ timeout: 10_000 });
  await expect(child.locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });
  await child.locator('.cm-content').click();

  await child.keyboard.press('F1');
  await expect(child.getByRole('combobox', { name: COMMAND_SEARCH })).toBeVisible({ timeout: 10_000 });
  await child.keyboard.type('Focus Next Search Result');
  await expect(child.getByRole('option').first()).toContainText(/Focus Next Search Result|聚焦下一个搜索结果|다음 검색 결과에 포커스/, {
    timeout: 10_000,
  });
  await child.keyboard.press('Enter');
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/f4\.ts$/);
  await expect(window.locator('[data-testid=search-panel]')).toBeVisible();
});

test('切换界面语言 → 结果区名称与 ⌘F 查找面板文案换成新语言', async ({ window, workspaceRoot }) => {
  await openResults(window, workspaceRoot);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.language', 'en'));
  const content = window.locator(`${SE} .cm-content`);
  await expect(content).toHaveAttribute('aria-label', 'Search editor results');
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.language', 'ko'));
  await expect(content).toHaveAttribute('aria-label', ko['search_editor.results_label']);
  await window.locator(`${SE} .cm-line`, { hasText: 'foo1' }).click();
  await window.keyboard.press('ControlOrMeta+KeyF');
  const find = window.locator(`${SE} .cm-search [name=search]`);
  await expect(find).toBeVisible();
  await expect(find).toHaveAttribute('placeholder', ko['editor.cm.find']);
  await expect(window.locator(`${SE} .cm-search [name=close]`)).toHaveAttribute('aria-label', ko['editor.cm.close']);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.language', 'en'));
});

test('光标在词上 → 高亮该词的出现处;editor.occurrencesHighlight=off 即时去掉', async ({ window, workspaceRoot }) => {
  await openResults(window, workspaceRoot);
  // 只看第 1 个结果行里的高亮(其它行的出现处是否在视口内与窗口高度有关)
  const line = window.locator(`${SE} .cm-line`, { hasText: 'foo1 ' });
  await line.click();
  // 光标放进该行第一个 qzxj(单击落点与字体宽度有关,直接设选区)
  await window.locator(`${SE} .cm-content`).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: CmView & { dispatch(s: unknown): void } } } }).cmTile.root.view;
    const doc = view.state.doc as unknown as { line(n: number): { from: number } };
    view.dispatch({ selection: { anchor: doc.line(4).from + '  1: q'.length } });
  });
  await expect(line.locator('.cm-selectionMatch')).toHaveCount(2);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.occurrencesHighlight', 'off'));
  await expect(window.locator(`${SE} .cm-selectionMatch`)).toHaveCount(0);
});
