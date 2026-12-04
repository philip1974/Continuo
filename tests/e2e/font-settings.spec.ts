// 编辑器 / 终端字体族与行高(BDD: src/__tests__/font-settings/)。
// 1. 设置页可见(搜 id)、改编辑器字体 / 行高 → 代码编辑器计算样式即时变化;恢复默认 → 回到默认;popout 子窗里的编辑器同样生效
// 2. 改终端字体 / 行高 → xterm 单元格尺寸变化、行列数随之重排(stty size),输出照常可读
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { DOCK_POPOUT } from './helpers/editor';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { CLOSE_SETTINGS, openSettings, RESET_DEFAULT_TEXT, settingsSearch } from './helpers/settings';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FONT_FAMILY_SETTING = /^(字体|Font family|글꼴)$/;
const editorRoots = (page: Page) => page.locator('[data-editor-panel-root]');
const setSetting = (page: Page, id: string, v: string | number) =>
  page.evaluate(([id, v]) => globalThis.__continuoTest!.setSettingValue(id as string, v as string | number), [id, v] as const);

/** 代码编辑器 `.cm-line` 的计算字体 / 行高。 */
const editorStyle = (page: Page) =>
  editorRoots(page)
    .locator('.cm-line')
    .first()
    .evaluate((el) => ({ font: getComputedStyle(el).fontFamily, lineHeight: getComputedStyle(el).lineHeight }));

async function launch(): Promise<{ app: ElectronApplication; win: Page }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui108-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui108-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\nexport const b = 2;\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await waitForAppReady(win);
  await waitForTestHooks(win);
  return { app, win };
}

test('编辑器字体 / 行高:设置页可改,代码编辑器即时生效,恢复默认;popout 子窗同样生效', async () => {
  test.setTimeout(120_000);
  const { app, win } = await launch();
  await openTreeItem(win, /^a\.ts$/);
  await expect(editorRoots(win).locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });
  const initial = await editorStyle(win);
  expect(initial.font).toContain('ui-monospace');

  // 设置页搜 id → 字体输入框;键入即写入设置(设置面板占着编辑器所在位置 → 关掉设置再看编辑器)
  const findInput = async () => {
    await openSettings(win);
    await settingsSearch(win).fill('editor.fontFamily');
    // 搜索结果只此一项:输入框可访问名 = 设置标题「字体」
    const main = win.locator('main');
    await expect(main.locator('code', { hasText: /^editor\.fontFamily$/ })).toBeVisible({ timeout: 5_000 });
    return { main, input: main.getByRole('textbox', { name: FONT_FAMILY_SETTING }) };
  };
  const closeSettings = () => win.getByRole('button', { name: CLOSE_SETTINGS }).click();
  let { main, input } = await findInput();
  await expect(input).toHaveValue(/ui-monospace/);
  await input.fill('"Courier New", monospace');
  await expect.poll(() => win.evaluate(() => globalThis.__continuoTest!.getSettingValue('editor.fontFamily'))).toBe(
    '"Courier New", monospace',
  );
  await closeSettings();
  await expect.poll(async () => (await editorStyle(win)).font).toContain('Courier New');

  // 行高:2(倍数)→ 13px × 2 = 26px;30(像素)→ 30px;0(自动)→ 默认
  await setSetting(win, 'editor.lineHeight', 2);
  await expect.poll(async () => (await editorStyle(win)).lineHeight).toBe('26px');
  await setSetting(win, 'editor.lineHeight', 30);
  await expect.poll(async () => (await editorStyle(win)).lineHeight).toBe('30px');
  await setSetting(win, 'editor.lineHeight', 0);
  await expect.poll(async () => (await editorStyle(win)).lineHeight).toBe(initial.lineHeight);

  // 恢复默认 → 回到默认字体
  ({ main, input } = await findInput());
  await main.getByRole('button', { name: RESET_DEFAULT_TEXT }).click();
  await expect(input).toHaveValue(/ui-monospace/);
  await closeSettings();
  await expect.poll(async () => (await editorStyle(win)).font).toBe(initial.font);

  // popout 子窗:编辑器组弹出后改设置,子窗里的编辑器即时跟随(子窗经设置跨窗同步写自己的 <html> 变量)
  await editorRoots(win).locator('xpath=ancestor::*[contains(@class,"dv-groupview")]').getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBeGreaterThan(1);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(editorRoots(child).locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });
  await setSetting(win, 'editor.fontFamily', 'Georgia');
  await setSetting(win, 'editor.lineHeight', 24);
  await expect.poll(async () => (await editorStyle(child)).font).toContain('Georgia');
  await expect.poll(async () => (await editorStyle(child)).lineHeight).toBe('24px');
});

// 第 172 轮 B 组 1:补全列表曾是 @codemirror/autocomplete 自带的 monospace、行高 1.2(+ 上下内边距),不随 editor.fontFamily。
// VSCode suggestWidgetRenderer:列表字体族 / 字号 / 行高取编辑器 fontInfo,每项高 = 行高。
test('补全列表字体 / 字号 / 行高同编辑器正文,改 editor.fontFamily / editor.lineHeight 即时跟随', async () => {
  test.setTimeout(60_000);
  const { win } = await launch();
  await openTreeItem(win, /^a\.ts$/);
  const content = editorRoots(win).locator('.cm-content');
  await expect(content).toContainText('export const a', { timeout: 10_000 });
  await content.evaluate((el) => {
    const view = (el as unknown as {
      cmTile: { root: { view: { state: { doc: { length: number } }; dispatch(spec: unknown): void; focus(): void } } };
    }).cmTile.root.view;
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.length } });
  });
  await win.keyboard.type('exp');
  const item = win.locator('.cm-tooltip-autocomplete > ul > li').first();
  await expect(item).toBeVisible({ timeout: 10_000 });
  /** 补全列表 / 项与代码行的计算字体、字号、行高与高度。 */
  const metrics = () =>
    win.evaluate(() => {
      const line = document.querySelector('[data-editor-panel-root] .cm-line')!;
      const ul = document.querySelector('.cm-tooltip-autocomplete > ul')!;
      const li = ul.querySelector('li')!;
      const s = (el: Element) => getComputedStyle(el);
      return {
        lineFont: s(line).fontFamily,
        ulFont: s(ul).fontFamily,
        lineSize: s(line).fontSize,
        liSize: s(li).fontSize,
        lineHeight: s(line).lineHeight,
        liLineHeight: s(li).lineHeight,
        liHeight: li.getBoundingClientRect().height,
        lineBoxHeight: line.getBoundingClientRect().height,
        // 列表最大高度能容纳的项数(与当前候选个数无关)
        visibleItems: parseFloat(s(ul).maxHeight) / li.getBoundingClientRect().height,
      };
    });
  const m = await metrics();
  expect(m.ulFont).toBe(m.lineFont);
  expect(m.liSize).toBe(m.lineSize);
  expect(m.liLineHeight).toBe(m.lineHeight);
  expect(Math.abs(m.liHeight - m.lineBoxHeight), JSON.stringify(m)).toBeLessThan(0.5);

  await setSetting(win, 'editor.fontFamily', 'Georgia');
  await setSetting(win, 'editor.lineHeight', 24);
  await expect(item).toBeVisible();
  await expect.poll(async () => (await metrics()).ulFont).toContain('Georgia');
  const after = await metrics();
  expect(after.ulFont).toBe(after.lineFont);
  expect(after.liLineHeight).toBe('24px');
  expect(Math.abs(after.liHeight - 24), JSON.stringify(after)).toBeLessThan(0.5);

  // 第 173 轮 A1:列表最大高度曾是按字号的 10em,行高变大后可见项锐减且末项截半。按项高算:默认与行高 30 都恰好 7 项(整数)。
  expect(Math.abs(m.visibleItems - 7), JSON.stringify(m)).toBeLessThan(0.02);
  expect(Math.abs(after.visibleItems - 7), JSON.stringify(after)).toBeLessThan(0.02);
  await setSetting(win, 'editor.lineHeight', 30);
  await expect.poll(async () => (await metrics()).liLineHeight).toBe('30px');
  const tall = await metrics();
  expect(Math.abs(tall.visibleItems - 7), JSON.stringify(tall)).toBeLessThan(0.02);
});

// 第 240 轮 B 组:查找 / 替换面板曾继承编辑器容器字号,editor.fontSize 28 时面板高 64 → 90、× 按钮变大。
// VSCode findWidget.css 固定高度 / 行高 / 字号,不随 editor.fontSize 与编辑器缩放。
test('代码编辑器查找面板字号 / 行高 / 高度不随 editor.fontSize 变化', async () => {
  test.setTimeout(60_000);
  const { win } = await launch();
  await openTreeItem(win, /^a\.ts$/);
  await expect(editorRoots(win).locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });
  await setSetting(win, 'editor.fontSize', 13);
  await editorRoots(win).locator('.cm-content').click();
  await win.keyboard.press('ControlOrMeta+KeyF');
  const panel = win.locator('.cm-search.cm-panel');
  await expect(panel.locator('[name="search"]')).toBeFocused();
  const metrics = () =>
    panel.evaluate((el) => {
      const close = el.querySelector('button[name=close]')!;
      return {
        fontSize: getComputedStyle(el).fontSize,
        lineHeight: getComputedStyle(el).lineHeight,
        height: Math.round(el.getBoundingClientRect().height),
        closeSize: getComputedStyle(close).fontSize,
      };
    });
  const lineSize = () => editorRoots(win).locator('.cm-line').first().evaluate((el) => getComputedStyle(el).fontSize);
  await expect.poll(lineSize).toBe('13px');
  const base = await metrics();
  expect(base.fontSize).toBe('13px');
  await setSetting(win, 'editor.fontSize', 28);
  await expect.poll(lineSize).toBe('28px');
  expect(await metrics()).toEqual(base);
});

/** 活动终端缓冲区文本。 */
const terminalText = (page: Page) => page.evaluate(() => globalThis.__continuoTest!.readActiveTerminalText() ?? '');

/** 跑 `stty size` 取 PTY 行列数,并量 xterm 屏幕元素算单元格尺寸。 */
async function terminalGeometry(page: Page, marker: string): Promise<{ rows: number; cols: number; cellW: number; cellH: number }> {
  await page.keyboard.type(`echo ${marker}; stty size\n`);
  let size: [number, number] = [0, 0];
  await expect
    .poll(async () => {
      const text = await terminalText(page);
      const at = text.lastIndexOf(`${marker}\n`);
      const m = at < 0 ? null : /^(\d+) (\d+)$/m.exec(text.slice(at + marker.length + 1));
      size = m ? [Number(m[1]), Number(m[2])] : [0, 0];
      return size[0];
    }, { timeout: 15_000 })
    .toBeGreaterThan(0);
  const box = (await page.locator('[data-testid=terminal-panel-view-xterm-host] .xterm-screen').boundingBox())!;
  const [rows, cols] = size;
  return { rows, cols, cellW: box.width / cols, cellH: box.height / rows };
}

test('终端字体 / 行高:改设置后单元格尺寸变化、行列数重排,输出照常可读', async () => {
  test.setTimeout(120_000);
  const { win } = await launch();
  expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
  await expect(win.locator('[data-testid=terminal-panel-view-xterm-host] .xterm-screen')).toBeVisible({ timeout: 15_000 });
  await win.locator('[data-testid=terminal-panel-view-xterm-host]').click();
  const base = await terminalGeometry(win, 'G0');

  // 行高 2 → 单元格高约翻倍,行数约减半
  await setSetting(win, 'terminal.integrated.lineHeight', 2);
  await expect.poll(async () => (await terminalGeometry(win, 'G1')).cellH, { timeout: 20_000 }).toBeGreaterThan(base.cellH * 1.7);
  const tall = await terminalGeometry(win, 'G2');
  expect(tall.rows).toBeLessThan(base.rows * 0.65);
  await setSetting(win, 'terminal.integrated.lineHeight', 1);

  // 字体换成比例字体 Arial(字符宽按 'W' 量,明显宽于等宽字体)→ 单元格变宽、列数变少
  await setSetting(win, 'terminal.integrated.fontFamily', 'Arial');
  await expect.poll(async () => (await terminalGeometry(win, 'G3')).cellW, { timeout: 20_000 }).toBeGreaterThan(base.cellW * 1.2);
  const wide = await terminalGeometry(win, 'G4');
  expect(wide.cols).toBeLessThan(base.cols);
  expect(await terminalText(win)).toContain('G4');

  // 清空终端字体 → 跟随编辑器字体;编辑器也是默认 → 回到终端默认字体链,单元格宽度复原
  await setSetting(win, 'terminal.integrated.fontFamily', '');
  await expect.poll(async () => Math.abs((await terminalGeometry(win, 'G5')).cellW - base.cellW), { timeout: 20_000 }).toBeLessThan(0.5);
});

// VSCode getMassagedFontFamily / _wrapInQuotes:用户字体后接默认等宽链、单个名字加引号 → 本机没装的字体 / 数字开头的名字
// 仍落到等宽字体(i 与 M 等宽),不回落系统比例字体。
test('编辑器字体填本机没有的字体 / 数字开头的名字 → 仍是等宽字体(i 与 M 等宽)', async () => {
  test.setTimeout(60_000);
  const { win } = await launch();
  await openTreeItem(win, /^a\.ts$/);
  await expect(editorRoots(win).locator('.cm-content')).toContainText('export const a', { timeout: 10_000 });
  /** 用代码行的计算字体量 10 个 i 与 10 个 M 的宽度。 */
  const glyphWidths = () =>
    editorRoots(win)
      .locator('.cm-line')
      .first()
      .evaluate((line) => {
        const style = getComputedStyle(line);
        const measure = (text: string) => {
          const span = document.createElement('span');
          // 不抄 font 简写:编辑器关连字(font-feature-settings)后 Chromium 的计算 font 简写序列化为空串
          span.style.fontFamily = style.fontFamily;
          span.style.fontSize = style.fontSize;
          span.style.whiteSpace = 'pre';
          span.style.position = 'absolute';
          span.textContent = text;
          document.body.appendChild(span);
          const w = span.getBoundingClientRect().width;
          span.remove();
          return w;
        };
        return { i: measure('iiiiiiiiii'), m: measure('MMMMMMMMMM'), family: style.fontFamily };
      });
  for (const family of ['Fira Code Not Installed Anywhere', '1st Font']) {
    await setSetting(win, 'editor.fontFamily', family);
    await expect.poll(async () => (await glyphWidths()).family).toContain(family);
    const w = await glyphWidths();
    expect(w.i).toBeGreaterThan(0);
    expect(Math.abs(w.i - w.m)).toBeLessThan(0.5);
  }
  // 编辑器正文不用连字(VSCode editor.fontLigatures 默认 false,第 213 轮 B 组 2)
  expect(
    await editorRoots(win).locator('.cm-content').first().evaluate((el) => getComputedStyle(el).fontFeatureSettings),
  ).toBe('"calt" 0, "liga" 0');
});
