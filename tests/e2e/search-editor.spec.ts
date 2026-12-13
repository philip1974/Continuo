// 搜索编辑器(BDD: src/__tests__/search-editor/):从搜索视图「在编辑器中打开」(⌘Enter / Alt+Enter)、结果为 VSCode `.code-search`
// 格式(上下文行默认 1)、改查询重新搜索、切换上下文行 / 改行数、双击结果跳到文件行列、F4 在命中间跳转;⌘S 另存为 `.code-search`,
// 关掉重开 / 重启后恢复查询与结果,再搜索变脏、⌘S 存回。走真实 main 搜索 worker。
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type ElectronApplication, type Page } from '@playwright/test';
import { focusExpect as expect } from './helpers/os-focus';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForTestHooks } from './helpers/app-ready';
import { editorTab, editorTabItem } from './helpers/editor';
import { QUICK_OPEN_SEARCH } from './helpers/palette';

const MAC = process.platform === 'darwin';
const OPEN_IN_EDITOR = MAC ? 'Meta+Enter' : 'Alt+Enter';
const QUERY = /^(搜索|Search|검색)$/;
const SE = '[data-search-editor]';

const FILE = ['line1', '    const needle = 3;', 'line3', 'line4', 'line5', 'line6', 'needle();', 'line8', ''].join('\n');

/** seed = 首次启动预置工作区;重启时不再写(保留会话)。 */
async function launch(ud: string, ws: string, seed = true): Promise<{ app: ElectronApplication; win: Page }> {
  if (seed) seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await waitForTestHooks(win);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  return { app, win };
}

/** 搜索编辑器结果文本(CodeMirror 文档)。 */
const resultsText = (win: Page) =>
  win.locator(`${SE} .cm-content`).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view;
    return view.state.doc.toString();
  });
const resultsSelection = (win: Page) =>
  win.locator(`${SE} .cm-content`).evaluate((el) => {
    const view = (el as unknown as {
      cmTile: { root: { view: { state: { sliceDoc(a: number, b: number): string; selection: { main: { from: number; to: number } } } } } };
    }).cmTile.root.view;
    return view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
  });
const resultsCursorLine = (win: Page) =>
  win.locator(`${SE} .cm-content`).evaluate((el) => {
    const view = (el as unknown as {
      cmTile: { root: { view: { state: { doc: { lineAt(p: number): { number: number } }; selection: { main: { head: number } } } } } };
    }).cmTile.root.view;
    return view.state.doc.lineAt(view.state.selection.main.head).number;
  });
/** 结果文本去掉摘要行(按界面语言)与其后的空行。 */
const resultsBody = async (win: Page) => (await resultsText(win)).replace(/^[^\n]*\n\n/, '');
const seQuery = (win: Page) => win.locator(SE).getByRole('textbox', { name: QUERY });

async function searchViewOpenInEditor(win: Page, query: string): Promise<void> {
  await win.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  await win.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = win.locator('[data-testid=search-panel]').getByRole('textbox', { name: QUERY });
  await expect(input).toBeActiveElement({ timeout: 10_000 });
  await input.fill(query);
  await expect(win.locator('[data-testid=search-panel] [data-search-status]')).toHaveText(/2/, { timeout: 10_000 });
  await input.press(OPEN_IN_EDITOR);
  await expect(editorTab(win, new RegExp(`^(搜索：|Search: |검색: )${query}`))).toBeVisible({ timeout: 10_000 });
}

/** 编辑器光标所在行文本(活动 CodeMirror 编辑器,不含搜索编辑器)。 */
const caretLine = (win: Page) =>
  win.evaluate(() => {
    const sel = document.getSelection();
    const line = (sel?.anchorNode instanceof Element ? sel.anchorNode : sel?.anchorNode?.parentElement)?.closest('.cm-line');
    return line && !line.closest('[data-search-editor]') ? line.textContent : null;
  });

test('从搜索视图在编辑器中打开;上下文行;改查询重搜;双击跳转;F4', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui268-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui268-ws-'));
  writeFileSync(path.join(ws, 'c.ts'), FILE);
  const { app, win } = await launch(ud, ws);
  try {
    await searchViewOpenInEditor(win, 'needle');
    // 上下文行默认 1:命中前后各一行,不相邻处空一行;摘要按界面语言
    await expect
      .poll(() => resultsBody(win), { timeout: 10_000 })
      .toBe(['c.ts:', '  1  line1', '  2:     const needle = 3;', '  3  line3', '', '  6  line6', '  7: needle();', '  8  line8', ''].join('\n'));
    await expect(win.locator(`${SE} .cm-searchMatch`).first()).toHaveText('needle');
    await expect(win.locator(SE).getByRole('spinbutton')).toHaveValue('1');

    // 关上下文行 → 只剩命中行;行数改成 2 → 开关打开,前后各两行
    const toggle = win.locator(SE).getByRole('button', { name: /^(切换上下文行|Toggle Context Lines|컨텍스트 줄 설정\/해제)$/ });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => resultsBody(win), { timeout: 10_000 }).toBe(['c.ts:', '  2:     const needle = 3;', '  7: needle();', ''].join('\n'));
    await win.locator(SE).getByRole('spinbutton').fill('2');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => resultsBody(win), { timeout: 10_000 }).toBe(
      ['c.ts:', '  1  line1', '  2:     const needle = 3;', '  3  line3', '  4  line4', '  5  line5', '  6  line6', '  7: needle();', '  8  line8', ''].join(
        '\n',
      ),
    );

    // 改查询 → 去抖后重新搜索,tab 标题跟随
    await seQuery(win).fill('line5');
    await expect.poll(() => resultsText(win), { timeout: 10_000 }).toContain('  5: line5\n');
    await expect(editorTab(win, /^(搜索：|Search: |검색: )line5/)).toBeVisible();

    // F4:选中下一个命中(结果获焦)
    await win.keyboard.press('F4');
    await expect.poll(() => resultsSelection(win), { timeout: 5_000 }).toBe('line5');

    // ⌃G 转到行作用于获焦的结果区(第 208 轮 A1:此前目标只看编辑器组的代码编辑器,无作用)
    await win.keyboard.press('Control+g');
    await win.keyboard.type('3');
    await win.keyboard.press('Enter');
    await expect(win.getByRole('combobox', { name: QUICK_OPEN_SEARCH })).toBeHidden();
    await expect.poll(() => resultsCursorLine(win), { timeout: 5_000 }).toBe(3);
    await expect(win.locator(`${SE} .cm-content`)).toBeActiveElement();

    // 双击命中行 → 在本组打开 c.ts 并定位到该行
    await win.locator(`${SE} .cm-line`, { hasText: '  5: line5' }).dblclick();
    await expect(editorTab(win, /^c\.ts/)).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => caretLine(win), { timeout: 10_000 }).toBe('line5');
    await win.screenshot({ path: test.info().outputPath('search-editor.png') });
  } finally {
    await closeDiscardingUnsaved(app);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第二百六十一轮 B 组:搜索编辑器活动时状态栏统计 / 编码 / 行尾按存盘全文(含 `# Query` 头部)算,点进结果区无「行 X，列 Y」,
// 行尾可改 CRLF 使 tab 变脏、存盘却固定 `\n`。VSCode 状态栏取结果代码编辑器;SearchEditorInput 不支持编码 → 无编码项;
// Continuo 结果区只读 → 无行尾项(VSCode onEOLChange 对只读编辑器不显示)
test('搜索编辑器:状态栏行列 / 统计按结果区,无编码 / 行尾项', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui845-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui845-ws-'));
  writeFileSync(path.join(ws, 'c.ts'), FILE);
  const { app, win } = await launch(ud, ws);
  try {
    await searchViewOpenInEditor(win, 'needle');
    await expect.poll(() => resultsText(win), { timeout: 10_000 }).toContain('c.ts:\n');
    const text = await resultsText(win);
    const lines = text.split('\n').length;
    const footer = win.locator('footer');
    await expect(footer).toContainText(new RegExp(`(?<!\\d)${lines} ?(lines|行|줄) · \\d+ ?(words|词|단어) · ${text.length} ?(chars|字符|자)`));
    await win.locator(`${SE} .cm-line`, { hasText: 'c.ts:' }).click();
    await expect(footer.locator('[data-statusbar-selection]')).toHaveText(/^(Ln 3, Col \d+|行 3，列 \d+|줄 3, 열 \d+)$/);
    await expect(footer.locator('[data-statusbar-encoding]')).toHaveCount(0);
    await expect(footer.locator('[data-statusbar-eol]')).toHaveCount(0);

    // 第 262 轮 A1:点状态栏位置项 / 查询框里 ⌃G → 转到行作用于结果区(此前「请先打开文本编辑器」)。VSCode 状态栏位置项执行
    // gotoLine,目标为活动编辑器 getControl() = 搜索编辑器的结果代码编辑器
    const quickOpen = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
    await footer.locator('[data-statusbar-selection]').click();
    await expect(quickOpen).toBeVisible();
    await win.keyboard.type('1');
    await win.keyboard.press('Enter');
    await expect(quickOpen).toBeHidden();
    await expect.poll(() => resultsCursorLine(win), { timeout: 5_000 }).toBe(1);
    await expect(win.locator(`${SE} .cm-content`)).toBeActiveElement();
    await seQuery(win).click();
    await win.keyboard.press('Control+g');
    await expect(quickOpen).toBeVisible();
    await win.keyboard.type('4');
    await win.keyboard.press('Enter');
    await expect(quickOpen).toBeHidden();
    await expect.poll(() => resultsCursorLine(win), { timeout: 5_000 }).toBe(4);
  } finally {
    await closeDiscardingUnsaved(app);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第 270 轮 A1:终端挡住搜索编辑器(同 dock 组、终端在前,结果区 DOM 被摘下)→ 转到行照常作用于其结果区,Enter 先露出编辑器组
//(VSCode GotoLineQuickAccessProvider 取活动编辑器 SearchEditor.getControl(),与焦点在终端无关);此前提示「请先打开文本编辑器」
test('终端挡住搜索编辑器:转到行输入 3 回车 → 露出搜索编辑器,结果区光标落到第 3 行', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui876-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui876-ws-'));
  writeFileSync(path.join(ws, 'c.ts'), FILE);
  const { app, win } = await launch(ud, ws);
  try {
    await searchViewOpenInEditor(win, 'needle');
    await expect.poll(() => resultsText(win), { timeout: 10_000 }).toContain('c.ts:\n');
    expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
    await expect(win.locator('[role=tab][data-panel-id^="terminal-"]').first()).toBeVisible({ timeout: 15_000 });
    await expect(win.locator(`${SE} .cm-content`)).toHaveCount(0); // 终端与编辑器同 dock 组,搜索编辑器被挡住
    expect(await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.gotoLine'))).toBe(true);
    const input = win.getByRole('combobox', { name: QUICK_OPEN_SEARCH });
    await expect(input).toHaveValue(':');
    await win.keyboard.type('3');
    await expect(win.getByRole('option')).toContainText('3');
    await win.keyboard.press('Enter');
    await expect(input).toBeHidden();
    await expect(win.locator(`${SE} .cm-content`)).toBeVisible();
    await expect.poll(() => resultsCursorLine(win), { timeout: 5_000 }).toBe(3);
  } finally {
    await closeDiscardingUnsaved(app);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

test('⌘S 另存为 .code-search;关掉重开 / 重启恢复查询与结果;再搜索变脏、⌘S 存回', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui268-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui268-ws-'));
  writeFileSync(path.join(ws, 'c.ts'), FILE);
  const saved = path.join(ws, 'needle.code-search');
  let { app, win } = await launch(ud, ws);
  try {
    await app.evaluate(({ dialog }, picked) => {
      const g = globalThis as unknown as { __saveDialogDefaults: string[] };
      g.__saveDialogDefaults = [];
      dialog.showSaveDialog = (async (...args: unknown[]) => {
        g.__saveDialogDefaults.push((args[args.length - 1] as { defaultPath?: string }).defaultPath ?? '');
        return { canceled: false, filePath: picked };
      }) as typeof dialog.showSaveDialog;
    }, saved);
    await searchViewOpenInEditor(win, 'needle');
    await expect.poll(() => resultsText(win), { timeout: 10_000 }).toContain('c.ts:\n');
    await seQuery(win).click();
    await win.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => (existsSync(saved) ? readFileSync(saved, 'utf8') : ''), { timeout: 10_000 }).toMatch(
      /^# Query: needle\n# ContextLines: 1\n\n.*2.*\n\nc\.ts:\n {2}1 {2}line1\n {2}2: {5}const needle = 3;\n/,
    );
    // 建议文件名 = 查询 + .code-search(工作区根下)
    expect(await app.evaluate(() => (globalThis as unknown as { __saveDialogDefaults: string[] }).__saveDialogDefaults)).toEqual([
      path.join(ws, 'needle.code-search'),
    ]);
    const tab = editorTab(win, /^(搜索：|Search: |검색: )needle/);
    await expect(tab).toBeVisible();
    const before = await resultsText(win);

    // 关掉再从资源管理器打开 → 查询与结果恢复
    await win.keyboard.press('ControlOrMeta+w');
    await expect(tab).toHaveCount(0);
    await win.getByRole('treeitem', { name: /^needle\.code-search$/ }).click();
    await expect(seQuery(win)).toHaveValue('needle', { timeout: 10_000 });
    expect(await resultsText(win)).toBe(before);
    await expect(win.locator(`${SE} .cm-searchMatch`).first()).toHaveText('needle');

    // 重启 → 会话恢复该 tab
    await closeDiscardingUnsaved(app);
    ({ app, win } = await launch(ud, ws, false));
    await expect(seQuery(win)).toHaveValue('needle', { timeout: 15_000 });
    await expect.poll(() => resultsText(win), { timeout: 10_000 }).toBe(before);

    // 再搜索(结果变了)→ 已修改;⌘S 直接存回
    await seQuery(win).fill('line3');
    await expect.poll(() => resultsText(win), { timeout: 10_000 }).toContain('  3: line3\n');
    const savedTab = editorTabItem(win, /^(搜索：|Search: |검색: )needle/);
    await expect(savedTab).toHaveAttribute('data-dirty', 'true');
    await seQuery(win).click();
    await win.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => readFileSync(saved, 'utf8'), { timeout: 10_000 }).toMatch(/^# Query: line3\n/);
    await expect(savedTab).toHaveAttribute('data-dirty', 'false');
  } finally {
    await closeDiscardingUnsaved(app);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第 348 轮 A1:搜索视图已含无标题与工作区外的已打开文件,「在编辑器中打开」重新搜索却只搜工作区下,条目比视图少。VSCode 搜索编辑器
// 同走 getLocalResults;标签 getUriLabel(relative):工作区外为绝对路径、无标题为 `/Untitled-N`(search-result 扩展认回 untitled)
test('在编辑器中打开:无标题与工作区外的已打开文件同样列出(排在工作区后),双击跳到对应 tab', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui1124-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui1124-ws-'));
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'ui1124-out-')));
  writeFileSync(path.join(ws, 'a.txt'), 'qzxse348 a\n');
  const outFile = path.join(outside, 'o.txt');
  writeFileSync(outFile, 'qzxse348 o\n');
  const { app, win } = await launch(ud, ws);
  const activeTab = () => win.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
  try {
    await win.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
    await win.keyboard.press('ControlOrMeta+n');
    await expect.poll(activeTab, { timeout: 10_000 }).toBe('untitled:Untitled-1');
    await expect.poll(() => win.evaluate(() => !!document.activeElement?.closest('main .cm-content'))).toBe(true);
    await win.keyboard.type('qzxse348 u');
    // 从 Finder 拖入打开工作区外文件(同 external-sync-outside-workspace)
    await win.evaluate(() => {
      const input = document.createElement('input');
      input.type = 'file';
      input.id = 'e2e-finder-drop';
      input.style.display = 'none';
      document.body.append(input);
    });
    await win.locator('#e2e-finder-drop').setInputFiles([outFile]);
    await win.locator('footer[data-statusbar]').evaluate((el) => {
      const input = document.getElementById('e2e-finder-drop') as HTMLInputElement;
      const dt = new DataTransfer();
      for (const f of Array.from(input.files!)) dt.items.add(f);
      input.remove();
      const r = el.getBoundingClientRect();
      const init = { dataTransfer: dt, clientX: r.x + 40, clientY: r.y + r.height / 2, bubbles: true, cancelable: true };
      el.dispatchEvent(new DragEvent('dragover', init));
      el.dispatchEvent(new DragEvent('drop', init));
    });
    await expect.poll(activeTab, { timeout: 10_000 }).toBe(outFile);

    await win.keyboard.press('ControlOrMeta+Shift+KeyF');
    const input = win.locator('[data-testid=search-panel]').getByRole('textbox', { name: QUERY });
    await expect(input).toBeActiveElement({ timeout: 10_000 });
    await input.fill('qzxse348');
    await expect(win.locator('[data-testid=search-panel] [data-search-status]')).toHaveText(/3\D+3/, { timeout: 10_000 });
    await input.press(OPEN_IN_EDITOR);
    await expect(editorTab(win, /^(搜索：|Search: |검색: )qzxse348/)).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(() => resultsBody(win), { timeout: 10_000 })
      .toBe(['a.txt:', '  1: qzxse348 a', '', '/Untitled-1:', '  1: qzxse348 u', '', `${outFile}:`, '  1: qzxse348 o', ''].join('\n'));

    await win.locator(`${SE} .cm-line`, { hasText: '  1: qzxse348 u' }).dblclick();
    await expect.poll(activeTab, { timeout: 10_000 }).toBe('untitled:Untitled-1');
    await editorTab(win, /^(搜索：|Search: |검색: )qzxse348/).click();
    await win.locator(`${SE} .cm-line`, { hasText: '  1: qzxse348 o' }).dblclick();
    await expect.poll(activeTab, { timeout: 10_000 }).toBe(outFile);
    await expect.poll(() => caretLine(win), { timeout: 10_000 }).toBe('qzxse348 o');
  } finally {
    await closeDiscardingUnsaved(app);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
