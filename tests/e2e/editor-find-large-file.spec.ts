// 大文件开着查找条时按键不卡(对齐 VSCode findModel:装饰 / 计数延迟更新,上限内用装饰跳转)。10 万行 / ~10MB 日志,查罕见词:
// 查找框逐字输入、查找条开着在正文打字、回车查找下一个,期间最长的帧间隔(单键阻塞主线程的最长时间)在上限内;计数最终正确。
// 修前每键 ~560–600ms(计数在按键里同步整篇扫描,回车由 CodeMirror findNext 再整篇搜索)。
// BDD: src/__tests__/editor-find-widget/
import { test, type Page } from '@playwright/test';
import { focusExpect as expect } from './helpers/os-focus';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

/** 每键耗时上限(ms)。宽松:e2e 与其它进程共享 CPU(构建机 / 本机负载下实测修后 ~30–60ms,修前 ~560ms)。 */
const KEY_BUDGET_MS = 150;
const LINES = 100_000;
const NEEDLE = 'needle-xyz';

function bigLog(lines = LINES): string {
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    out.push(
      `${String(i).padStart(6, '0')} INFO 2026-11-27T12:00:00.000Z worker-${i % 16} heartbeat ok latency=${i % 997}ms queue=${i % 31} payload=abcdefghij`,
    );
    if (i === lines - 10) out.push(`${String(i).padStart(6, '0')} WARN ${NEEDLE} found once`);
  }
  return out.join('\n') + '\n';
}

/**
 * 开始记录帧间隔(rAF 心跳):按键路径上的同步长任务会推迟下一帧,最大帧间隔 ≈ 单键阻塞主线程的最长时间(含渲染)。
 * 不用 Event Timing:CodeMirror 的正文输入经 DOM 观察者在别的任务里处理,按键事件条目量不到。
 */
async function startFrameMonitor(win: Page): Promise<void> {
  await win.evaluate(() => {
    const g = globalThis as unknown as { __frameGaps: number[]; __frameStop?: () => void };
    g.__frameStop?.();
    g.__frameGaps = [];
    let last = performance.now();
    let id = 0;
    const tick = (now: number) => {
      g.__frameGaps.push(now - last);
      last = now;
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    g.__frameStop = () => cancelAnimationFrame(id);
  });
}

/** 停止记录,返回最大帧间隔(ms)。 */
async function maxFrameGap(win: Page): Promise<number> {
  await win.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  return win.evaluate(() => {
    const g = globalThis as unknown as { __frameGaps: number[]; __frameStop?: () => void };
    g.__frameStop?.();
    return Math.round(Math.max(0, ...g.__frameGaps));
  });
}

test('10 万行文件:查找条开着时输入查询 / 正文打字 / 回车下一个,每键 < 150ms;计数最终正确', async () => {
  test.setTimeout(180_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui118-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui118-ws-'));
  try {
    writeFileSync(path.join(ws, 'big.log'), bigLog());
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const cdp = await win.context().newCDPSession(win);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      await win.locator('text=big.log').first().click();
      await expect(win.locator('.cm-content')).toBeVisible({ timeout: 30_000 });
      await win.locator('.cm-content').click();
      await win.keyboard.press('ControlOrMeta+KeyF');
      const search = win.locator('.cm-search [name="search"]');
      const count = win.locator('.cm-search .cm-search-count');
      await expect(search).toBeActiveElement();

      // 1. 查找框逐字输入罕见词
      await startFrameMonitor(win);
      for (const ch of NEEDLE) await win.keyboard.type(ch, { delay: 30 });
      const typing = await maxFrameGap(win);
      // 数完后选中这个匹配(VSCode findOnType;大文档等计数分片扫完再跳,不在按键里整篇搜索)
      await expect(count).toHaveText('1 / 1', { timeout: 10_000 });

      // 2. 回车查找下一个(计数已完整:用已数到的匹配跳转)
      await startFrameMonitor(win);
      await win.keyboard.press('Enter');
      const enter = await maxFrameGap(win);
      await expect(count).toHaveText('1 / 1');

      // 3. 查找条开着,在正文打字(大文档编辑后约 100ms 重数,期间沿用随编辑移动的旧匹配)
      await win.locator('.cm-content').click({ position: { x: 40, y: 10 } });
      await startFrameMonitor(win);
      await win.keyboard.type(`${NEEDLE} `, { delay: 30 });
      const editing = await maxFrameGap(win);
      await expect(count).toHaveText(/^\D*\b2\b\D*$/, { timeout: 10_000 });

      // 4. 不存在的词:期间不报「无结果」,数完才报
      await search.click();
      await search.selectText();
      await startFrameMonitor(win);
      await win.keyboard.type('zz-none-q', { delay: 30 });
      const absent = await maxFrameGap(win);
      await expect(count).toHaveText(/^(No results|无结果|결과 없음)$/, { timeout: 10_000 });

      console.log(`[editor-find-large-file] max key ms: typing=${typing} enter=${enter} editing=${editing} absent=${absent}`);
      expect(typing).toBeLessThan(KEY_BUDGET_MS);
      expect(enter).toBeLessThan(KEY_BUDGET_MS);
      expect(editing).toBeLessThan(KEY_BUDGET_MS);
      expect(absent).toBeLessThan(KEY_BUDGET_MS);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// ⌘D / ⇧⌘L 对不再出现的词(BDD: src/__tests__/editor-text-commands/ 第 6 条):修前 CodeMirror 一次扫整篇,8.7 MB 日志卡约 0.5s;
// 修后分片搜索,按键期间最长帧间隔在上限内,结果不变(没有别的匹配 → 仍是一个选区)。8 万行 ≈ 8.4 MB。
test('8 万行日志:选中只出现一次的词后 ⌘D / ⇧⌘L 每键 < 150ms,结果仍是一个选区', async () => {
  test.setTimeout(180_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui210-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui210-ws-'));
  try {
    writeFileSync(path.join(ws, 'big.log'), bigLog(80_000));
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const cdp = await win.context().newCDPSession(win);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      await win.locator('text=big.log').first().click();
      await expect(win.locator('.cm-content')).toBeVisible({ timeout: 30_000 });
      await win.locator('.cm-content').click();
      // 经查找选中唯一出现的词,Esc 关查找条(选区留在匹配上)
      await win.keyboard.press('ControlOrMeta+KeyF');
      await win.keyboard.type(NEEDLE);
      const count = win.locator('.cm-search .cm-search-count');
      await expect(count).toHaveText('1 / 1', { timeout: 10_000 });
      await win.keyboard.press('Enter');
      await win.keyboard.press('Escape');
      // 状态栏选区项:多个选区时显示「N 个选区」
      const status = win.locator('[data-statusbar-selection]');
      const selectedText = () => win.evaluate(() => window.getSelection()?.toString() ?? '');
      await expect.poll(selectedText).toBe(NEEDLE);

      await startFrameMonitor(win);
      await win.keyboard.press('ControlOrMeta+KeyD');
      const addNext = await maxFrameGap(win);
      await startFrameMonitor(win);
      await win.keyboard.press('ControlOrMeta+Shift+KeyL');
      const selectAll = await maxFrameGap(win);
      console.log(`[editor-find-large-file] max key ms: cmd+d=${addNext} cmd+shift+l=${selectAll}`);
      await expect.poll(selectedText).toBe(NEEDLE);
      await expect(status).not.toHaveText(/^\d+ (selections|选择|선택 항목)/);
      expect(addNext).toBeLessThan(KEY_BUDGET_MS);
      expect(selectAll).toBeLessThan(KEY_BUDGET_MS);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第 286 轮:查找条「选中所有匹配」(⌥Enter / 「全部」按钮 / 查找框 ⇧⌘L)修前不封顶:6250 个匹配全部选成光标,接着输入一个字符
// CodeMirror 多光标输入(changeByRange,O(n²))卡 3.5–4s。修后同编辑区 ⇧⌘L 超过 1000 个不选(选区不动),输入只改一处。
// 10 万行短行(~1.4 MB),每 16 行一个 hit。BDD: src/__tests__/editor-find-widget/(选中所有匹配)。
test('10 万行:查找 6250 处后 ⌥Enter 超上限不选,接着输入一个字符最长帧间隔 < 500ms,只插入一处', async () => {
  test.setTimeout(180_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui930-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui930-ws-'));
  try {
    const lines = Array.from({ length: LINES }, (_, i) => `line ${i} ${i % 16 === 5 ? 'hit' : 'pad'}`);
    writeFileSync(path.join(ws, 'many.txt'), lines.join('\n') + '\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const cdp = await win.context().newCDPSession(win);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      await win.locator('text=many.txt').first().click();
      await expect(win.locator('.cm-content')).toBeVisible({ timeout: 30_000 });
      await win.locator('.cm-content').click();
      /** 活动编辑器的选区数与文档里 Z 的个数(CodeMirror 视图挂在 .cm-content 的 cmTile 上)。 */
      const probe = () =>
        win.evaluate(() => {
          type View = { state: { selection: { ranges: unknown[] }; doc: { toString(): string } } };
          const content = document.querySelector('main .cm-content') as unknown as { cmTile?: { root?: { view?: View } } } | null;
          const view = content?.cmTile?.root?.view;
          return view ? { ranges: view.state.selection.ranges.length, z: view.state.doc.toString().split('Z').length - 1 } : null;
        });
      await win.keyboard.press('ControlOrMeta+KeyF');
      await win.keyboard.type('hit');
      // 计数封顶(FIND_MATCH_LIMIT 1000):显示「1000+」类文本
      await expect(win.locator('.cm-search .cm-search-count')).toHaveText(/1000/, { timeout: 10_000 });
      // 回到编辑区(查找条开着),⌥Enter 选中所有匹配,接着输入一个字符
      await win.locator('.cm-content').click({ position: { x: 40, y: 10 } });
      await startFrameMonitor(win);
      await win.keyboard.press('Alt+Enter');
      await win.keyboard.type('Z');
      const gap = await maxFrameGap(win);
      console.log(`[editor-find-large-file] select all 6250 + type: max frame gap ${gap}ms`);
      expect(await probe()).toEqual({ ranges: 1, z: 1 });
      expect(gap).toBeLessThan(500);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第 287 轮:⇧⌥ 列选择 / ⌥⌘↑↓ 等加光标入口修前不封顶:⇧⌥ 单击第 5001 行一次产生 5001 个光标,接着输入一个字符最长帧 ~2.2s
//(1 万行 ~8.4s)。修后在选区层统一截断为 1000 个(VSCode multiCursorLimit)并提示一次。BDD: src/__tests__/editor-mouse-multicursor/
test('5001 行:⇧⌥ 单击末行列选择截断为 1000 个光标并提示,接着输入一个字符最长帧间隔 < 500ms', async () => {
  test.setTimeout(180_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui932-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui932-ws-'));
  try {
    const lines = Array.from({ length: 5001 }, (_, i) => `row ${String(i).padStart(5, '0')} abcdef`);
    writeFileSync(path.join(ws, 'rows.txt'), lines.join('\n') + '\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const cdp = await win.context().newCDPSession(win);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      await win.locator('text=rows.txt').first().click();
      await expect(win.locator('.cm-content')).toBeVisible({ timeout: 30_000 });
      // 光标放在第 1 行行首(列选择起点是已有光标)
      await win.locator('main .cm-content .cm-line').first().click({ position: { x: 1, y: 5 } });
      await win.keyboard.press('ControlOrMeta+Home');
      type View = {
        state: { selection: { ranges: unknown[]; main: { head: number } }; doc: { line(n: number): { from: number }; toString(): string; lineAt(p: number): { number: number } } };
        scrollDOM: HTMLElement;
        lineBlockAt(pos: number): { top: number };
        coordsAtPos(pos: number): { left: number; top: number; bottom: number } | null;
      };
      /** 活动编辑器的选区数、主光标行号与文档里 Z 的个数(CodeMirror 视图挂在 .cm-content 的 cmTile 上)。 */
      const probe = () =>
        win.evaluate(() => {
          const content = document.querySelector('main .cm-content') as unknown as { cmTile?: { root?: { view?: View } } } | null;
          const view = content?.cmTile?.root?.view;
          if (!view) return null;
          const { selection, doc } = view.state;
          return { ranges: selection.ranges.length, mainLine: doc.lineAt(selection.main.head).number, z: doc.toString().split('Z').length - 1 };
        });
      // 滚到末行,取第 5001 行第 4 列的坐标
      const point = async () =>
        win.evaluate(() => {
          const content = document.querySelector('main .cm-content') as unknown as { cmTile?: { root?: { view?: View } } } | null;
          const view = content!.cmTile!.root!.view!;
          const pos = view.state.doc.line(5001).from + 4;
          view.scrollDOM.scrollTop = view.lineBlockAt(pos).top - 40;
          const c = view.coordsAtPos(pos);
          return c ? { x: c.left + 1, y: (c.top + c.bottom) / 2 } : null;
        });
      await expect.poll(point, { timeout: 10_000 }).not.toBeNull();
      const p = (await point())!;
      await win.keyboard.down('Shift');
      await win.keyboard.down('Alt');
      await win.mouse.click(p.x, p.y);
      await win.keyboard.up('Alt');
      await win.keyboard.up('Shift');
      await expect.poll(probe).toEqual({ ranges: 1000, mainLine: 1, z: 0 });
      await expect(win.locator('.toast__message').filter({ hasText: /1000/ })).toHaveCount(1);
      await startFrameMonitor(win);
      await win.keyboard.type('Z');
      const gap = await maxFrameGap(win);
      console.log(`[editor-find-large-file] column select 5001 rows + type: max frame gap ${gap}ms`);
      await expect.poll(probe).toEqual({ ranges: 1000, mainLine: 1, z: 1000 });
      expect(gap).toBeLessThan(500);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第 288 轮:已有 1000 个光标时 ⌥ 单击加光标,修前截断以新光标(CodeMirror addRange 设为主)为中心保留,丢掉原主光标、新光标成了
// 主光标。修后同 VSCode:新光标被截掉、主光标仍是原光标,并提示。BDD: src/__tests__/editor-mouse-multicursor/
test('1300 行:⇧⌥ 单击第 1000 行得 1000 个光标后 ⌥ 单击第 1100 行,主光标仍在第 1 行、第 1100 行未加入并提示', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui938-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui938-ws-'));
  try {
    writeFileSync(path.join(ws, 'rows.txt'), Array.from({ length: 1300 }, (_, i) => `row ${i} abcdef`).join('\n') + '\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const cdp = await win.context().newCDPSession(win);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      await win.locator('text=rows.txt').first().click();
      await expect(win.locator('.cm-content')).toBeVisible({ timeout: 30_000 });
      await win.locator('main .cm-content .cm-line').first().click({ position: { x: 1, y: 5 } });
      await win.keyboard.press('ControlOrMeta+Home');
      type View = {
        state: { selection: { ranges: { head: number }[]; main: { head: number } }; doc: { line(n: number): { from: number }; lineAt(p: number): { number: number } } };
        scrollDOM: HTMLElement;
        lineBlockAt(pos: number): { top: number };
        coordsAtPos(pos: number): { left: number; top: number; bottom: number } | null;
      };
      /** 选区数、主光标行号、首末光标行号。 */
      const probe = () =>
        win.evaluate(() => {
          const content = document.querySelector('main .cm-content') as unknown as { cmTile?: { root?: { view?: View } } } | null;
          const view = content?.cmTile?.root?.view;
          if (!view) return null;
          const { selection, doc } = view.state;
          const lineOf = (p: number) => doc.lineAt(p).number;
          return { ranges: selection.ranges.length, mainLine: lineOf(selection.main.head), first: lineOf(selection.ranges[0]!.head), last: lineOf(selection.ranges.at(-1)!.head) };
        });
      /** 滚到第 n 行,取其第 2 列的坐标。 */
      const point = (n: number) =>
        win.evaluate((line) => {
          const content = document.querySelector('main .cm-content') as unknown as { cmTile?: { root?: { view?: View } } } | null;
          const view = content!.cmTile!.root!.view!;
          const pos = view.state.doc.line(line).from + 2;
          view.scrollDOM.scrollTop = view.lineBlockAt(pos).top - 40;
          const c = view.coordsAtPos(pos);
          return c ? { x: c.left + 1, y: (c.top + c.bottom) / 2 } : null;
        }, n);
      await expect.poll(() => point(1000), { timeout: 10_000 }).not.toBeNull();
      const p1000 = (await point(1000))!;
      await win.keyboard.down('Shift');
      await win.keyboard.down('Alt');
      await win.mouse.click(p1000.x, p1000.y);
      await win.keyboard.up('Alt');
      await win.keyboard.up('Shift');
      await expect.poll(probe).toEqual({ ranges: 1000, mainLine: 1, first: 1, last: 1000 });
      await expect(win.locator('.toast__message').filter({ hasText: /1000/ })).toHaveCount(0);
      await expect.poll(() => point(1100), { timeout: 10_000 }).not.toBeNull();
      const p1100 = (await point(1100))!;
      await win.keyboard.down('Alt');
      await win.mouse.click(p1100.x, p1100.y);
      await win.keyboard.up('Alt');
      await expect(win.locator('.toast__message').filter({ hasText: /1000/ })).toHaveCount(1);
      await expect.poll(probe).toEqual({ ranges: 1000, mainLine: 1, first: 1, last: 1000 });
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第七十轮:大文档里光标在词内按 ⇧⌘L / ⌘F2 —— 修前先派发「选中当前词」事务,后台分片扫描随即被任何事务(后台解析等)作废,
// 只剩选中的那个词。修后直接用光标处单词开始扫描,扫描期间只看文档变化;日志在末尾持续追加时也能完成。
// BDD: src/__tests__/editor-text-commands/ 第 6 条。8 万行 ≈ 8.4 MB。
test('8 万行日志:光标在词内 ⇧⌘L 选中全部出现处(含持续追加时),⌘F2 同;扫描期间用户操作作废扫描', async () => {
  test.setTimeout(180_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui214-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui214-ws-'));
  let appender: ReturnType<typeof setInterval> | undefined;
  try {
    const WORD = 'tripword';
    const lines = bigLog(80_000).split('\n');
    for (const at of [10, 40_000, 79_990]) lines[at] = `${lines[at]} ${WORD} marker`;
    const file = path.join(ws, 'big.log');
    writeFileSync(file, lines.join('\n'));
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const cdp = await win.context().newCDPSession(win);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      await win.locator('text=big.log').first().click();
      await expect(win.locator('.cm-content')).toBeVisible({ timeout: 30_000 });
      await win.locator('.cm-content').click();
      const status = win.locator('[data-statusbar-selection]');
      /** 活动编辑器的全部选区文本(CodeMirror 视图挂在 .cm-content 的 cmTile 上)。 */
      const selections = () =>
        win.evaluate(() => {
          type View = { state: { selection: { ranges: Array<{ from: number; to: number }> }; sliceDoc(a: number, b: number): string } };
          const content = document.querySelector('main .cm-content') as unknown as { cmTile?: { root?: { view?: View } } } | null;
          const view = content?.cmTile?.root?.view;
          return view ? view.state.selection.ranges.map((r) => view.state.sliceDoc(r.from, r.to)) : null;
        });
      /** 经查找跳到第一个 WORD,Esc 关查找条,光标移进词内(空选区)。 */
      const caretInWord = async () => {
        await win.keyboard.press('ControlOrMeta+KeyF');
        await win.keyboard.press('ControlOrMeta+KeyA');
        await win.keyboard.type(WORD);
        await expect(win.locator('.cm-search .cm-search-count')).toHaveText(/\b3\b/, { timeout: 10_000 });
        await win.keyboard.press('Enter');
        await win.keyboard.press('Escape');
        await win.keyboard.press('ArrowLeft');
        await win.keyboard.press('ArrowRight');
        await win.keyboard.press('ArrowRight');
      };

      await caretInWord();
      await win.keyboard.press('ControlOrMeta+Shift+KeyL');
      await expect.poll(selections, { timeout: 10_000 }).toEqual([WORD, WORD, WORD]);
      await expect(status).toHaveText(/^3\D/);

      // ⌘F2(更改所有匹配项)同一实现
      await caretInWord();
      await win.keyboard.press('ControlOrMeta+F2');
      await expect.poll(selections, { timeout: 10_000 }).toEqual([WORD, WORD, WORD]);

      // 第七十一轮:扫描期间用户点击 / Esc / ↓ / 输入 → 扫描作废,结果不再迟到改写选区(修前扫完把选区换成全部出现处,
      // 接着打字就改掉屏幕外多处)。⌘F2 同一实现。
      // 模拟慢时钟:每读一次 performance.now() 前进 20ms → 分片扫描每个时间片只扫一块(8 万行 ≈ 260 块,每块一个宏任务),
      // 扫描必然跨过按键之后的用户操作。用真实时钟时 indexOf 一个时间片就扫完整篇,这些用例失去鉴别力(第 134 轮)。
      // 「不操作」对照:同样的慢时钟下扫描在等待时间内扫完并套用(3 个选区)—— 其余用例的 1 个选区才说明是被作废。
      await win.evaluate(() => {
        const g = globalThis as unknown as { __realNow?: () => number };
        const real = performance.now.bind(performance);
        g.__realNow = real;
        let skew = 0;
        performance.now = () => real() + (skew += 20);
      });
      const cases: Array<[string, string, () => Promise<void>]> = [
        ['不操作(对照)', 'ControlOrMeta+Shift+KeyL', async () => {}],
        [
          '点击',
          'ControlOrMeta+Shift+KeyL',
          async () => {
            // 点编辑区可见部分的中间(.cm-content 极高,其左上角在视口外)
            const box = (await win.locator('main .cm-scroller').first().boundingBox())!;
            await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          },
        ],
        ['Esc', 'ControlOrMeta+Shift+KeyL', () => win.keyboard.press('Escape')],
        ['↓', 'ControlOrMeta+Shift+KeyL', () => win.keyboard.press('ArrowDown')],
        ['输入', 'ControlOrMeta+Shift+KeyL', () => win.keyboard.type('Q')],
        ['⌘F2 后 ↓', 'ControlOrMeta+F2', () => win.keyboard.press('ArrowDown')],
      ];
      for (const [name, key, act] of cases) {
        await caretInWord();
        await win.keyboard.press(key);
        // 按键当下扫描还没扫完(异步),操作落在扫描期间
        expect((await selections())?.length, name).toBe(1);
        await act();
        await win.waitForTimeout(2_500); // 修前扫描在这段时间内扫完并套用
        expect((await selections())?.length, name).toBe(name === '不操作(对照)' ? 3 : 1);
        if (name === '输入') await win.keyboard.press('Backspace'); // 还原(下一轮 caretInWord 要数到 3 个)
      }
      await win.evaluate(() => {
        const g = globalThis as unknown as { __realNow?: () => number };
        if (g.__realNow) performance.now = g.__realNow;
      });

      // 日志在末尾持续追加(每 50ms 一行,最多 60 行;外部修改自动重载)期间按 ⇧⌘L
      await caretInWord();
      let n = 0;
      appender = setInterval(() => {
        if (++n > 60) return clearInterval(appender);
        appendFileSync(file, `\n${String(n).padStart(6, '0')} INFO appended ${n % 3 === 0 ? WORD : 'plain'} line`);
      }, 50);
      await win.waitForTimeout(400);
      await win.keyboard.press('ControlOrMeta+Shift+KeyL');
      await expect.poll(async () => (await selections())?.length ?? 0, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
      expect(n).toBeGreaterThan(5); // 扫描期间确实在追加
      clearInterval(appender);
      expect(new Set(await selections())).toEqual(new Set([WORD]));
    } finally {
      clearInterval(appender);
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});
