// 全部折叠:选区两端不藏进折叠(打字不改看不见的代码)、大文档一次全部折完(不只折已解析的前约 100KB)、区域多时按 VSCode
// editor.foldingMaximumRegions(5000)截断不冻结主线程(修前 4.8 万区域的 2MB JSON 冻结约 9 秒)。
// BDD: src/__tests__/editor-text-commands/(第 5 条)
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { COMMAND_LIST, commandPaletteInput } from './helpers/palette';

const NEST = [
  'class A {',
  '  m1() {',
  '    return 1;',
  '  }',
  '  m2() {',
  '    if (x) {',
  '      y();',
  '    }',
  '  }',
  '}',
  'const z = 1;',
  '',
].join('\n');

/** 约 850KB 的 TS:2500 个类,每个 4 个方法、方法里一个 if(共 22500 个区域)。 */
function bigTs(): string {
  let s = '';
  for (let c = 0; c < 2500; c++) {
    s += `class C${c} {\n`;
    for (let m = 0; m < 4; m++) s += `  m${m}(a: number) {\n    if (a > ${m}) {\n      return a * ${c};\n    }\n    return 0;\n  }\n`;
    s += '}\n';
  }
  return s;
}

/** 约 2MB 的 JSON:1.2 万个对象,每个含数组 / 对象 / 嵌套数组(共约 4.8 万个区域)。 */
function bigJson(): string {
  const obj = [];
  for (let i = 0; i < 12000; i++) obj.push({ id: i, name: `n${i}`, tags: ['a', 'b'], nested: { x: i, y: [i, i + 1] } });
  return JSON.stringify(obj, null, 2);
}

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function open(file: string, content: string): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'fold-large-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'fold-large-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, file), content);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openTreeItem(win, new RegExp(`^${file.replace('.', '\\.')}$`));
  await expect(win.locator('.cm-content .cm-line').first()).toBeVisible({ timeout: 20_000 });
  await win.locator('.cm-content').click();
  return win;
}

interface ViewLike {
  state: {
    doc: { toString(): string; length: number; lineAt(pos: number): { number: number; to: number } };
    selection: { ranges: ReadonlyArray<{ anchor: number; head: number }> };
    field(f: unknown, require: false): unknown;
  };
  dispatch(tr: unknown): void;
  focus(): void;
}

/** 在页面里拿到 CodeMirror 视图跑 fn(只读状态或设选区)。 */
function withView<T, A>(win: Page, fn: (view: ViewLike, arg: A) => T, arg: A): Promise<T> {
  return win.locator('.cm-content').first().evaluate(
    (el, [src, a]) => {
      const view = (el as unknown as { cmTile: { root: { view: ViewLike } } }).cmTile.root.view;
      return (new Function('view', 'arg', `return (${src})(view, arg);`) as (v: ViewLike, a: unknown) => T)(view, a);
    },
    [fn.toString(), arg] as const,
  ) as Promise<T>;
}

const selection = (win: Page) => withView(win, (v) => v.state.selection.ranges.map((r) => [r.anchor, r.head]), null);
const setSelection = (win: Page, anchor: number, head: number) =>
  withView(win, (v, [a, h]: [number, number]) => v.dispatch({ selection: { anchor: a, head: h } }), [anchor, head] as [number, number]);

/** 折叠占位符数(含嵌套在别的折叠里的,按 foldState 的 RangeSet 计) + 已折叠的行号。 */
function foldInfo(win: Page): Promise<{ count: number; lines: number[] }> {
  return withView(
    win,
    (v) => {
      // foldState 是 DecorationSet 字段:在 state 的 values 里找 size + between 的那个(与 placeholder 数一致)
      const values = (v.state as unknown as { values: unknown[] }).values;
      type Set = { between(f: number, t: number, cb: (from: number, to: number, value: unknown) => void): void };
      const lines: number[] = [];
      let count = 0;
      for (const x of values) {
        const s = x as Set;
        if (!s || typeof s !== 'object' || typeof s.between !== 'function' || !('chunkPos' in s)) continue;
        const found: number[] = [];
        let replace = true;
        s.between(0, v.state.doc.length, (from, _to, value) => {
          const spec = (value as { spec?: { widget?: unknown } } | undefined)?.spec;
          if (!spec?.widget) replace = false;
          found.push(v.state.doc.lineAt(from).number);
        });
        if (replace && found.length > count) {
          count = found.length;
          lines.splice(0, lines.length, ...found);
        }
      }
      return { count, lines: lines.sort((a, b) => a - b) };
    },
    null,
  );
}

async function runFromPalette(win: Page, query: string, title: RegExp): Promise<void> {
  await win.keyboard.press('ControlOrMeta+Shift+p');
  const input = commandPaletteInput(win);
  await expect(input).toBeVisible();
  await input.fill(query);
  // 有查询时最近用过的命令排在前面(「Fold All」首项可能是刚用过的「Unfold All」,刻意行为):按标题找到目标项,
  // 用方向键移过去再回车(与用户键盘操作同一路径),不假定它是首项。
  const options = win.getByRole('listbox', { name: COMMAND_LIST }).getByRole('option');
  await expect(options.filter({ hasText: title }).first()).toBeVisible();
  const index = await options.evaluateAll(
    (els, src) => els.findIndex((el) => new RegExp(src).test((el.textContent ?? '').trim())),
    title.source,
  );
  expect(index).toBeGreaterThanOrEqual(0);
  for (let i = 0; i < index; i++) await win.keyboard.press('ArrowDown');
  await expect(options.nth(index)).toHaveAttribute('aria-selected', 'true');
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
}
const FOLD_ALL = /^(全部折叠|Fold All|모두 접기)/;
const UNFOLD_ALL = /^(全部展开|Unfold All|모두 펼치기)/;

/** rAF 心跳记录最大帧间隔(主线程被阻塞的最长时间)。 */
async function startFrameMonitor(win: Page): Promise<void> {
  await win.evaluate(() => {
    const g = globalThis as unknown as { __gap: number; __gapStop?: () => void; __t0: number };
    g.__gap = 0;
    g.__t0 = performance.now();
    let last = performance.now();
    let id = 0;
    const tick = (now: number) => {
      g.__gap = Math.max(g.__gap, now - last);
      last = now;
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    g.__gapStop = () => cancelAnimationFrame(id);
  });
}
async function stopFrameMonitor(win: Page): Promise<{ maxGap: number; elapsed: number }> {
  return win.evaluate(() => {
    const g = globalThis as unknown as { __gap: number; __gapStop?: () => void; __t0: number };
    g.__gapStop?.();
    return { maxGap: Math.round(g.__gap), elapsed: Math.round(performance.now() - g.__t0) };
  });
}

test('选区一端在折叠内容里:全部折叠后该端移到折叠头行尾,打字后括号仍配对、被折叠的代码不变', async () => {
  test.setTimeout(90_000);
  const win = await open('nest.ts', NEST);
  const y = NEST.indexOf('y();');
  const classEnd = NEST.indexOf('\n'); // 第 1 行行尾 = 类折叠起点
  // 审计场景:从 if 体内选到 const 行首 → anchor 移到类头行尾,head 不动
  await setSelection(win, y, NEST.indexOf('const z'));
  await runFromPalette(win, 'Fold All', FOLD_ALL);
  await expect.poll(() => selection(win)).toEqual([[classEnd, NEST.indexOf('const z')]]);
  await runFromPalette(win, 'Unfold All', UNFOLD_ALL);
  // 从 if 体内向上选到类头行尾 → anchor 被藏;修后整个选区收到类头行尾,打字只在那里插入
  await setSelection(win, y, classEnd);
  await runFromPalette(win, 'Fold All', FOLD_ALL);
  await expect.poll(() => selection(win)).toEqual([[classEnd, classEnd]]);
  await win.keyboard.type('X');
  await runFromPalette(win, 'Unfold All', UNFOLD_ALL);
  const doc = await withView(win, (v) => v.state.doc.toString(), null);
  expect(doc).toBe(NEST.replace('class A {', 'class A {X'));
  expect(doc.split('{').length).toBe(doc.split('}').length);
});

test('约 850KB 的 TS:全部折叠最终折完整篇(此前只折已解析的前约 100KB),期间不冻结', async () => {
  test.setTimeout(120_000);
  const win = await open('big.ts', bigTs());
  await startFrameMonitor(win);
  await runFromPalette(win, 'Fold All', FOLD_ALL);
  // 截到 5000 个区域:2500 个类(第 0 层)全折 + 第 1 层按文档顺序取前 2500 个方法
  await expect.poll(async () => (await foldInfo(win)).count, { timeout: 60_000 }).toBe(5000);
  const { maxGap, elapsed } = await stopFrameMonitor(win);
  const { lines } = await foldInfo(win);
  // 最后一个类(远超 100KB 处)也折了
  expect(lines).toContain(2499 * 26 + 1);
  console.log(`[editor-fold-all-large] big.ts: maxFrameGap=${maxGap}ms elapsed(from monitor start)=${elapsed}ms`);
  test.info().annotations.push({ type: 'perf', description: `big.ts maxFrameGap=${maxGap}ms` });
  expect(maxGap).toBeLessThan(1500);
});

test('约 2MB / 4.8 万区域的 JSON:全部折叠按 5000 上限截断,主线程不冻结(修前约 9 秒)', async () => {
  test.setTimeout(120_000);
  const win = await open('big.json', bigJson());
  await startFrameMonitor(win);
  await runFromPalette(win, 'Fold All', FOLD_ALL);
  await expect.poll(async () => (await foldInfo(win)).count, { timeout: 60_000 }).toBe(5000);
  const { maxGap, elapsed } = await stopFrameMonitor(win);
  console.log(`[editor-fold-all-large] big.json: maxFrameGap=${maxGap}ms elapsed(from monitor start)=${elapsed}ms`);
  test.info().annotations.push({ type: 'perf', description: `big.json maxFrameGap=${maxGap}ms` });
  expect(maxGap).toBeLessThan(1500);
  // 顶层数组(第 1 行)折叠
  expect((await foldInfo(win)).lines[0]).toBe(1);
});
