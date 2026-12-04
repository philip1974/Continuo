// 查找面板(mac 键位,其它平台取 Windows / Linux 变体):⌘F 空选区带入光标处单词(VSCode seedSearchStringFromSelection 默认
// always)、⌥⌘L 在选区中查找与全部替换只改范围内、保留大小写把 Foo → Qux、⌥Enter 选中所有正则匹配、⌘⌥Enter 全部替换、查找框获焦
// ⇧⌘L 按查找条件选中所有匹配。修前:⌘F 空选区查找框为空;没有在选区中查找 / 保留大小写;⌥Enter / ⌘⌥Enter / 查找框 ⇧⌘L 无反应。
// BDD: src/__tests__/editor-find-widget/
import { test, type Locator, type Page } from '@playwright/test';
import { focusExpect as expect } from './helpers/os-focus';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const MAC = process.platform === 'darwin';
const DOC_START = MAC ? 'Meta+ArrowUp' : 'Control+Home';
const REGEXP_KEY = MAC ? 'Meta+Alt+KeyR' : 'Alt+KeyR';
const IN_SELECTION_KEY = MAC ? 'Meta+Alt+KeyL' : 'Alt+KeyL';
const PRESERVE_CASE_KEY = MAC ? 'Meta+Alt+KeyP' : 'Alt+KeyP';

const lines = (win: Page) => win.locator('.cm-content .cm-line').allTextContents();

/** 主编辑器的选区([from, to] 列表)。 */
function selections(content: Locator): Promise<number[][]> {
  return content.evaluate((el) => {
    const view = (el as unknown as {
      cmTile: { root: { view: { state: { selection: { ranges: readonly { from: number; to: number }[] } } } } };
    }).cmTile.root.view;
    return view.state.selection.ranges.map((r) => [r.from, r.to]);
  });
}

async function openFile(win: Page, file: string): Promise<void> {
  await win.locator(`text=${file}`).first().click();
  await expect(win.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  await win.locator('.cm-content').click();
  await win.keyboard.press(DOC_START);
}

test('⌘F 带入单词;⌥⌘L 在选区中查找 / 全部替换只改选区;保留大小写;⌥Enter / ⌘⌥Enter / 查找框 ⇧⌘L', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui266-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui266-ws-'));
  try {
    writeFileSync(path.join(ws, 'seed.ts'), 'export function fooBar() {}\nfooBar();\n');
    writeFileSync(path.join(ws, 'scope.txt'), 'foo 1\nfoo 2\nfoo 3\nfoo 4\n');
    writeFileSync(path.join(ws, 'case.txt'), 'foo Foo FOO FooBar\n');
    writeFileSync(path.join(ws, 'nums.txt'), 'a1 b22 c333\n');
    writeFileSync(path.join(ws, 'words.txt'), 'ab x ab y ab\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      // 测焦点:关掉 Playwright 的焦点模拟,按真实焦点判定
      const cdp = await win.context().newCDPSession(win);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      const content = win.locator('.cm-content');
      const search = win.locator('.cm-search [name="search"]');
      const replace = win.locator('.cm-search input[name="replace"]');
      const count = win.locator('.cm-search .cm-search-count');

      // 1. ⌘F 空选区:带入光标处单词(fo|oBar)
      await openFile(win, 'seed.ts');
      await win.keyboard.press('ArrowDown');
      await win.keyboard.press('ArrowRight');
      await win.keyboard.press('ArrowRight');
      await win.keyboard.press('ControlOrMeta+KeyF');
      await expect(search).toBeActiveElement();
      await expect(search).toHaveValue('fooBar');
      await expect(count).toHaveText(/2/);
      await win.keyboard.press('Escape');

      // 2. ⌥⌘L:选中第 2–3 行后开启,计数只算范围内;全部替换只改范围内;再按关闭
      await openFile(win, 'scope.txt');
      await win.keyboard.press('ArrowDown');
      await win.keyboard.press('Shift+ArrowDown');
      await win.keyboard.press('Shift+ArrowDown');
      // 先开在选区中查找再输入:输入查找词会把选区移到匹配上(VSCode findOnType)
      await win.keyboard.press('ControlOrMeta+Alt+KeyF');
      await search.click();
      await win.keyboard.press(IN_SELECTION_KEY);
      await expect(win.locator('.cm-search input[name="inSelection"]')).toBeChecked();
      await win.keyboard.press('ControlOrMeta+KeyA');
      await win.keyboard.type('foo');
      await expect(count).toHaveText(/2/);
      await expect(win.locator('.cm-line.cm-findScope')).toHaveCount(2);
      await replace.click();
      await win.keyboard.type('bar');
      await win.locator('.cm-search button[name="replaceAll"]').click();
      expect(await lines(win)).toEqual(['foo 1', 'bar 2', 'bar 3', 'foo 4', '']);
      await search.click();
      await win.keyboard.press(IN_SELECTION_KEY);
      await expect(win.locator('.cm-search input[name="inSelection"]')).not.toBeChecked();
      await expect(win.locator('.cm-line.cm-findScope')).toHaveCount(0);
      await expect(count).toHaveText(/2/);
      await win.keyboard.press('Escape');

      // 3. 保留大小写(⌥⌘P):foo → qux,Foo → Qux,FOO → QUX,FooBar → QuxBar
      await openFile(win, 'case.txt');
      await win.keyboard.press('ControlOrMeta+Alt+KeyF');
      await search.click();
      await win.keyboard.press('ControlOrMeta+KeyA');
      await win.keyboard.type('foo');
      await replace.click();
      await win.keyboard.press('ControlOrMeta+KeyA');
      await win.keyboard.type('qux');
      await win.keyboard.press(PRESERVE_CASE_KEY);
      await expect(win.locator('.cm-search input[name="preserveCase"]')).toBeChecked();
      // 4. 替换框里 ⌘⌥Enter 全部替换
      await win.keyboard.press('ControlOrMeta+Alt+Enter');
      expect(await lines(win)).toEqual(['qux Qux QUX QuxBar', '']);
      await win.keyboard.press(PRESERVE_CASE_KEY);
      await win.keyboard.press('Escape');

      // 5. ⌥Enter:正则 \d+ 全部选中为多个选区,焦点回到编辑区
      await openFile(win, 'nums.txt');
      await win.keyboard.press('ControlOrMeta+KeyF');
      await win.keyboard.press(REGEXP_KEY);
      await win.keyboard.type('\\d+');
      await expect(count).toHaveText(/3/);
      await win.keyboard.press('Alt+Enter');
      expect(await selections(content)).toEqual([
        [1, 2],
        [4, 6],
        [8, 11],
      ]);
      await expect(content).toBeActiveElement();
      await win.keyboard.press(REGEXP_KEY);
      await win.keyboard.press('Escape');
      await win.keyboard.press('Escape');

      // 6. 查找框获焦 ⇧⌘L:按查找词选中所有匹配,焦点留在查找框
      await openFile(win, 'words.txt');
      await win.keyboard.press('ArrowRight');
      await win.keyboard.press('ArrowRight');
      await win.keyboard.press('ArrowRight');
      await win.keyboard.press('ControlOrMeta+KeyF');
      await win.keyboard.press('ControlOrMeta+KeyA');
      await win.keyboard.type('ab');
      await expect(search).toBeActiveElement();
      await win.keyboard.press('ControlOrMeta+Shift+KeyL');
      expect(await selections(content)).toEqual([
        [0, 2],
        [5, 7],
        [10, 12],
      ]);
      await expect(search).toBeActiveElement();
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

test('在选区中查找开着时编辑区 ⇧⌘L 只选范围内的匹配;关掉范围后选全篇(VSCode MultiCursorSession.selectAll(searchScope))', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui843-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui843-ws-'));
  try {
    writeFileSync(path.join(ws, 'scope.txt'), 'foo 1\nfoo 2\nfoo 3\nfoo 4\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const cdp = await win.context().newCDPSession(win);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      const content = win.locator('.cm-content');
      const search = win.locator('.cm-search [name="search"]');
      const inSelection = win.locator('.cm-search input[name="inSelection"]');
      const line2 = win.locator('.cm-content .cm-line').nth(1);

      await openFile(win, 'scope.txt');
      await win.keyboard.press('ArrowDown');
      await win.keyboard.press('Shift+ArrowDown');
      await win.keyboard.press('Shift+ArrowDown'); // 第 2、3 行
      await win.keyboard.press('ControlOrMeta+Alt+KeyF');
      await search.click();
      await win.keyboard.press(IN_SELECTION_KEY);
      await expect(inSelection).toBeChecked();
      // 编辑区第 2 行 foo 里放空光标 ⇧⌘L:只选第 2、3 行的 foo(此前 4 个)
      await line2.click({ position: { x: 3, y: 5 } });
      await expect(content).toBeActiveElement();
      await win.keyboard.press('ControlOrMeta+Shift+KeyL');
      await expect.poll(() => selections(content)).toEqual([
        [6, 9],
        [12, 15],
      ]);
      // 关掉范围后照旧选全篇
      await search.click();
      await win.keyboard.press(IN_SELECTION_KEY);
      await expect(inSelection).not.toBeChecked();
      await line2.click({ position: { x: 3, y: 5 } });
      await win.keyboard.press('ControlOrMeta+Shift+KeyL');
      await expect.poll(() => selections(content)).toEqual([
        [0, 3],
        [6, 9],
        [12, 15],
        [18, 21],
      ]);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});
