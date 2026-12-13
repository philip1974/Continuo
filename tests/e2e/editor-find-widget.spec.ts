// 编辑器 ⌘F 查找面板:匹配计数 / 无结果播报、⌥⌘F 替换(Windows / Linux Ctrl+H)、⌥⌘C 切换大小写、↑ 历史(对齐 VSCode findWidget)。
// BDD: src/__tests__/editor-find-widget/
import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { openTreeItem } from './helpers/explorer';
import { focusExpect } from './helpers/os-focus';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const MAC = process.platform === 'darwin';
const REPLACE_KEY = MAC ? 'Meta+Alt+KeyF' : 'Control+KeyH';
const CASE_KEY = MAC ? 'Meta+Alt+KeyC' : 'Alt+KeyC';
const FOO_154 = Array.from({ length: 154 }, (_, i) => `const foo${i} = ${i};`).join('\n') + '\n';

/** 在查找框里像用户一样重新输入(默认面板在 keyup 时提交查询;fill 只发 input 事件)。 */
async function retype(win: Page, text: string): Promise<void> {
  await win.locator('.cm-search [name="search"]').selectText();
  await win.keyboard.type(text);
}

async function openFind(win: Page): Promise<void> {
  await win.locator('.cm-content').click();
  await win.keyboard.press('ControlOrMeta+KeyF');
  await expect(win.locator('.cm-search [name="search"]')).toBeFocused();
}

test('查找:计数「当前 / 总数」、无结果标红并播报、⌥⌘F 聚焦替换框、⌥⌘C 切换大小写、↑ 翻历史', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-find-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-find-ws-'));
  try {
    writeFileSync(path.join(ws, 'find.ts'), FOO_154);
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      await win.locator('text=find.ts').first().click();
      await expect(win.locator('.cm-content')).toBeVisible({ timeout: 10_000 });

      await openFind(win);
      const search = win.locator('.cm-search [name="search"]');
      const count = win.locator('.cm-search .cm-search-count');
      await expect(count).toHaveAttribute('role', 'status');

      // 计数:输入即选中光标后第一个匹配(VSCode findOnType)→「n / 154」,回车 n+1
      await win.keyboard.type('foo');
      await expect(count).toHaveText(/^\d+ \/ 154$/);
      const n = Number((await count.textContent())!.split(' ')[0]);
      await win.keyboard.press('Enter');
      await expect(count).toHaveText(`${n + 1} / 154`);

      // 无结果:计数区(live region)显示「无结果」,查找框 aria-invalid
      await retype(win, 'zzz-no-such');
      await expect(count).toHaveText(/^(No results|无结果|결과 없음)$/);
      await expect(search).toHaveAttribute('aria-invalid', 'true');
      await retype(win, 'foo1');
      await expect(search).not.toHaveAttribute('aria-invalid', 'true');
      await win.keyboard.press('Enter');

      // ⌥⌘C(Windows / Linux Alt+C):翻转区分大小写,复选框同步
      const caseBox = win.locator('.cm-search [name="case"]');
      await expect(caseBox).not.toBeChecked();
      await win.keyboard.press(CASE_KEY);
      await expect(caseBox).toBeChecked();
      await win.keyboard.press(CASE_KEY);
      await expect(caseBox).not.toBeChecked();

      // 选项是查找框后的 Aa / ab / .* toggle(同终端 / 在文件中查找,src/__tests__/find-options-parity):同顺序、20px 方块,
      // 勾选态有主色描边;点击翻转
      const options = win.getByRole('group', { name: /^(搜索选项|Search options|검색 옵션)$/ });
      await expect(options.locator('[aria-hidden="true"]')).toHaveText(['Aa', 'ab', '.*']);
      await expect(options.getByRole('checkbox')).toHaveCount(3);
      const caseLabel = options.locator('label').first();
      const box = await caseLabel.boundingBox();
      expect([Math.round(box!.width), Math.round(box!.height)]).toEqual([20, 20]);
      const shadow = () => caseLabel.evaluate((el) => getComputedStyle(el).boxShadow);
      expect(await shadow()).toBe('none');
      await caseLabel.click();
      await expect(caseBox).toBeChecked();
      expect(await shadow()).not.toBe('none');
      await caseLabel.click();
      await expect(caseBox).not.toBeChecked();

      // ↑ 历史:先前回车提交过 foo / foo1
      await retype(win, 'foo22');
      await win.keyboard.press('Enter');
      await win.keyboard.press('ArrowUp');
      await expect(search).toHaveValue('foo1');
      await win.keyboard.press('ArrowUp');
      await expect(search).toHaveValue('foo');
      await win.keyboard.press('ArrowDown');
      await expect(search).toHaveValue('foo1');

      // Esc 关闭后在编辑区按 ⌥⌘F(Windows / Linux Ctrl+H)(VSCode StartFindReplaceAction):空选区 → 打开面板并聚焦全选查找框;
      // 查找框获焦时再按 → 替换框;单行非空选区 → 带入并聚焦替换框(第 328 轮前一律进替换框)
      await win.keyboard.press('Escape');
      await expect(win.locator('.cm-search')).toHaveCount(0);
      await win.locator('.cm-content').click();
      await win.keyboard.press(REPLACE_KEY);
      await expect(search).toBeFocused();
      expect(await search.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd, el.value.length])).toEqual([0, 4, 4]);
      await win.keyboard.press(REPLACE_KEY);
      await expect(win.locator('.cm-search input[name="replace"]')).toBeFocused();
      await win.keyboard.press('Escape');
      await expect(win.locator('.cm-search')).toHaveCount(0);
      await win.locator('.cm-content').click();
      await win.keyboard.press(MAC ? 'Meta+ArrowUp' : 'Control+Home');
      await win.keyboard.press('Shift+End');
      await win.keyboard.press(REPLACE_KEY);
      await expect(win.locator('.cm-search input[name="replace"]')).toBeFocused();
      await expect(search).toHaveValue('const foo0 = 0;');

      // 查找框 Tab → 替换框;替换框 Tab → 区分大小写(VSCode findWidget Tab 顺序)
      await search.focus();
      await win.keyboard.press('Tab');
      await focusExpect(win.locator('.cm-search input[name="replace"]')).toBeActiveElement();
      await win.keyboard.press('Tab');
      await focusExpect(caseBox).toBeActiveElement();
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 组 id 按最小空号复用:组移除时须丢掉该组的查找状态(VSCode 组的代码编辑器控件连同查找状态一起销毁)
test('组 2 查找 zzz → 关掉组 2 → 再拆分(复用 editor:2):新组没有查找面板', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-find-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-find-ws-'));
  try {
    writeFileSync(path.join(ws, 'a.txt'), 'foo zzz\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      await openTreeItem(win, /^a\.txt$/);
      const groups = win.locator('[data-editor-panel-root]');
      await expect(groups.first().locator('.cm-content')).toContainText('foo zzz');
      await groups.first().locator('.cm-content').click();
      await win.keyboard.press('ControlOrMeta+Backslash');
      await expect(groups).toHaveCount(2, { timeout: 10_000 });
      const g2 = groups.nth(1);
      await g2.locator('.cm-content').click();
      await win.keyboard.press('ControlOrMeta+KeyF');
      await expect(g2.locator('.cm-search [name="search"]')).toBeFocused();
      await win.keyboard.type('zzz');
      await expect(g2.locator('.cm-search .cm-search-count')).toHaveText(/\b1\b/);
      await g2.locator('.cm-content').click();
      await win.keyboard.press('ControlOrMeta+KeyW');
      await expect(groups).toHaveCount(1, { timeout: 10_000 });

      await groups.first().locator('.cm-content').click();
      await win.keyboard.press('ControlOrMeta+Backslash');
      await expect(groups).toHaveCount(2, { timeout: 10_000 });
      await expect(groups.nth(1).locator('.cm-content')).toContainText('foo zzz');
      await expect(win.locator('.cm-search')).toHaveCount(0);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// VSCode 换文件夹重载窗口:查找部件关闭、查找词为空。同窗切换文件夹组 id(editor:1)不变,不能带出上一个文件夹的面板与查找词
test('ws1 查找 secret → 同窗切到 ws2 打开 b.txt:没有查找面板', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-find-'));
  const ws1 = mkdtempSync(path.join(tmpdir(), 'continuo-find-ws1-'));
  const ws2 = mkdtempSync(path.join(tmpdir(), 'continuo-find-ws2-'));
  try {
    writeFileSync(path.join(ws1, 'a.txt'), 'secret\n');
    writeFileSync(path.join(ws2, 'b.txt'), 'public\n');
    seedExplorerJson(ud, { root: ws1 });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      await openTreeItem(win, /^a\.txt$/);
      await expect(win.locator('.cm-content')).toContainText('secret');
      await openFind(win);
      await win.keyboard.type('secret');
      await expect(win.locator('.cm-search .cm-search-count')).toHaveText(/\b1\b/);

      await app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
      }, ws2);
      expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFolder'))).toBe(true);
      await openTreeItem(win, /^b\.txt$/);
      await expect(win.locator('.cm-content')).toContainText('public');
      await expect(win.locator('.cm-search')).toHaveCount(0);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws1, { recursive: true, force: true });
    rmSync(ws2, { recursive: true, force: true });
  }
});

// 同一文件夹换写法(大小写不敏感卷上只差大小写)重新打开不算换文件夹(main 回复 sameFolder):查找面板与查找词保留
test('WsOne 查找 secret → 同窗打开 wsone(同一文件夹另一写法)打开 b.txt:查找面板仍在、查找词 secret', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-find-'));
  const parent = mkdtempSync(path.join(tmpdir(), 'continuo-find-alias-'));
  try {
    const ws = path.join(parent, 'WsOne');
    mkdirSync(ws);
    test.skip(!existsSync(path.join(parent, 'wsone')), 'needs a case-insensitive volume');
    writeFileSync(path.join(ws, 'a.txt'), 'secret\n');
    writeFileSync(path.join(ws, 'b.txt'), 'b secret\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      await openTreeItem(win, /^a\.txt$/);
      await expect(win.locator('.cm-content')).toContainText('secret');
      await openFind(win);
      await win.keyboard.type('secret');
      await expect(win.locator('.cm-search .cm-search-count')).toHaveText(/\b1\b/);

      await app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
      }, path.join(parent, 'wsone'));
      expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFolder'))).toBe(true);
      await openTreeItem(win, /^b\.txt$/);
      await expect(win.locator('.cm-content')).toContainText('b secret');
      await expect(win.locator('.cm-search [name="search"]')).toHaveValue('secret');
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

// 第 239 轮 A1-2:两组时 setRoot 关掉旧写法的干净 tab 会把组删空,回复到达时组不在 → 非活动组的查找状态曾丢失
test('两组各查找(secret / zzz)→ 同窗打开同一文件夹另一写法:两组的查找面板与查找词都保留', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-find-'));
  const parent = mkdtempSync(path.join(tmpdir(), 'continuo-find-alias-'));
  try {
    const ws = path.join(parent, 'WsOne');
    mkdirSync(ws);
    test.skip(!existsSync(path.join(parent, 'wsone')), 'needs a case-insensitive volume');
    writeFileSync(path.join(ws, 'a.txt'), 'foo zzz secret\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      await openTreeItem(win, /^a\.txt$/);
      const groups = win.locator('[data-editor-panel-root]');
      await expect(groups.first().locator('.cm-content')).toContainText('foo zzz');
      await groups.first().locator('.cm-content').click();
      await win.keyboard.press('ControlOrMeta+Backslash');
      await expect(groups).toHaveCount(2, { timeout: 10_000 });
      for (const [i, word] of [[0, 'secret'], [1, 'zzz']] as const) {
        const g = groups.nth(i);
        await g.locator('.cm-content').click();
        await win.keyboard.press('ControlOrMeta+KeyF');
        await expect(g.locator('.cm-search [name="search"]')).toBeFocused();
        await win.keyboard.type(word);
        await expect(g.locator('.cm-search .cm-search-count')).toHaveText(/\b1\b/);
      }

      await app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
      }, path.join(parent, 'wsone'));
      expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.files.openFolder'))).toBe(true);
      await expect(groups).toHaveCount(2, { timeout: 10_000 });
      await expect(groups.nth(0).locator('.cm-content')).toContainText('foo zzz');
      await expect(groups.nth(1).locator('.cm-content')).toContainText('foo zzz');
      await expect(groups.nth(0).locator('.cm-search [name="search"]')).toHaveValue('secret');
      await expect(groups.nth(1).locator('.cm-search [name="search"]')).toHaveValue('zzz');
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

// VSCode findController.onDidChangeModel:同组换文件后查找部件仍显示(不抢焦点),查找词带过去,区分大小写等选项共享
test('同组切换 tab:查找面板仍开、查找词与区分大小写带到新文件,焦点留在编辑器', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-find-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-find-ws-'));
  try {
    writeFileSync(path.join(ws, 'a.txt'), 'foo Foo\n');
    writeFileSync(path.join(ws, 'b.txt'), 'Foo foo foo\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      await openTreeItem(win, /^a\.txt$/);
      await openTreeItem(win, /^b\.txt$/);
      await openTreeItem(win, /^a\.txt$/);
      await expect(win.locator('.cm-content')).toContainText('foo Foo');

      await openFind(win);
      await win.keyboard.type('foo');
      await win.keyboard.press(CASE_KEY);
      await expect(win.locator('.cm-search [name="case"]')).toBeChecked();
      await win.locator('.cm-content').click();
      await focusExpect(win.locator('.cm-content')).toBeActiveElement();

      // 下一个编辑器(mac ⌥⌘→,其它 Ctrl+PageDown)
      await win.keyboard.press(MAC ? 'Alt+Meta+ArrowRight' : 'Control+PageDown');
      await expect(win.locator('.cm-content')).toContainText('Foo foo foo');
      await expect(win.locator('.cm-search [name="search"]')).toHaveValue('foo');
      await expect(win.locator('.cm-search [name="case"]')).toBeChecked();
      await expect(win.locator('.cm-search .cm-search-count')).toHaveText(/\b2\b/);
      await focusExpect(win.locator('.cm-content')).toBeActiveElement();

      // 关掉后切回 a.txt:不再显示
      await win.keyboard.press('Escape');
      await expect(win.locator('.cm-search')).toHaveCount(0);
      await win.keyboard.press(MAC ? 'Alt+Meta+ArrowLeft' : 'Control+PageUp');
      await expect(win.locator('.cm-content')).toContainText('foo Foo');
      await expect(win.locator('.cm-search')).toHaveCount(0);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});
