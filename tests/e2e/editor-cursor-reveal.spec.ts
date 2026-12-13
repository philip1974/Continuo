// 编辑器光标移动与视口(第 323 轮 B 组):有选区时 ↓ 落到选区终点下一行、PageDown 一次翻页(⇧↓ 照旧扩选;自动换行下端点在折行点
// 时从端点所在视觉行移动——第 324 轮);⌘D 加的匹配在视口外
// 时居中;单击只露出一半的底部行后该行完整可见。BDD: src/__tests__/editor-text-commands/、src/__tests__/editor-mouse-multicursor/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { cmRanges } from './helpers/codemirror';
import { waitForTestHooks } from './helpers/app-ready';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const DOC = Array.from({ length: 400 }, (_, i) => `line ${String(i + 1).padStart(3, '0')} foo text`).join('\n');

async function launch(doc = DOC): Promise<{ win: Page; content: Locator }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'cr-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'cr-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.txt'), doc);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await openTreeItem(win, /^a\.txt$/);
  const content = win.locator('.cm-content').first();
  await expect(content).toContainText(doc.slice(0, doc.indexOf('\n')), { timeout: 10_000 });
  await content.click();
  await win.keyboard.press('ControlOrMeta+Home');
  return { win, content };
}

/** 设选区(行 1 起、列 0 起),不滚动。 */
function select(content: Locator, line: number, from: number, to: number): Promise<void> {
  return content.evaluate(
    (el, [l, a, b]) => {
      const view = (el as unknown as {
        cmTile: { root: { view: { state: { doc: { line(n: number): { from: number } } }; dispatch(s: unknown): void } } };
      }).cmTile.root.view;
      const start = view.state.doc.line(l!).from;
      view.dispatch({ selection: { anchor: start + a!, head: start + b! } });
    },
    [line, from, to],
  );
}

const scrollTop = (content: Locator): Promise<number> =>
  content.evaluate((el) => (el.closest('.cm-scroller') as HTMLElement).scrollTop);

test('有选区时 ↓ 落到选区终点下一行;PageDown 一次就翻页;⇧↓ 照旧扩选', async () => {
  test.setTimeout(90_000);
  const { win, content } = await launch();
  await select(content, 10, 0, 8);
  await win.keyboard.press('ArrowDown');
  await expect.poll(async () => (await cmRanges(content)).ranges).toEqual(['11:8']);

  // 鼠标拖选(CodeMirror 把 assoc 误存成 goal column)后 ↓ 同样落到终点的列,不是下一行行首
  const [p0, p8] = await content.evaluate((el) => {
    const view = (el as unknown as {
      cmTile: { root: { view: { state: { doc: { line(n: number): { from: number } } }; coordsAtPos(p: number, side?: number): { left: number; top: number; bottom: number } | null } } };
    }).cmTile.root.view;
    const from = view.state.doc.line(10).from;
    return [view.coordsAtPos(from, 1)!, view.coordsAtPos(from + 8, -1)!];
  });
  await win.mouse.move(p0!.left + 1, (p0!.top + p0!.bottom) / 2);
  await win.mouse.down();
  await win.mouse.move(p8!.left, (p8!.top + p8!.bottom) / 2, { steps: 4 });
  await win.mouse.up();
  await expect.poll(async () => (await cmRanges(content)).ranges).toEqual(['10:0->10:8']);
  await win.keyboard.press('ArrowDown');
  await expect.poll(async () => (await cmRanges(content)).ranges).toEqual(['11:8']);

  await select(content, 10, 2, 6);
  await win.keyboard.press('ArrowUp');
  await expect.poll(async () => (await cmRanges(content)).ranges).toEqual(['9:2']);

  await select(content, 5, 0, 4);
  expect(await scrollTop(content)).toBe(0);
  await win.keyboard.press('PageDown');
  await expect.poll(() => scrollTop(content)).toBeGreaterThan(100);
  const [after] = (await cmRanges(content)).ranges;
  expect(Number(after!.split(':')[0])).toBeGreaterThan(10);

  // ⇧↓ 照旧扩选(锚点不动)
  await select(content, 20, 0, 4);
  await win.keyboard.press('Shift+ArrowDown');
  await expect.poll(async () => (await cmRanges(content)).ranges).toEqual(['20:0->21:4']);
});

type WrapView = {
  state: { doc: { line(n: number): { from: number; to: number } }; selection: { main: { head: number; assoc: number; empty: boolean } } };
  coordsAtPos(pos: number, side?: number): { top: number; left: number; bottom: number } | null;
};

/** 第 2 行(长折行)各视觉行的起始位置与顶边。 */
function wrapRows(content: Locator): Promise<{ starts: number[]; tops: number[] }> {
  return content.evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: WrapView } } }).cmTile.root.view;
    const line = view.state.doc.line(2);
    const starts: number[] = [];
    const tops: number[] = [];
    for (let p = line.from; p < line.to; p++) {
      const top = view.coordsAtPos(p, 1)!.top;
      if (!tops.length || top > tops[tops.length - 1]! + 2) {
        starts.push(p);
        tops.push(top);
      }
    }
    return { starts, tops };
  });
}

/** 主光标(按 assoc 画在哪一侧)所在的第 2 行视觉行下标,另附 head / assoc。 */
function headRow(content: Locator, tops: number[]): Promise<{ row: number; head: number; assoc: number; empty: boolean }> {
  return content.evaluate((el, rowTops) => {
    const view = (el as unknown as { cmTile: { root: { view: WrapView } } }).cmTile.root.view;
    const { head, assoc, empty } = view.state.selection.main;
    const top = view.coordsAtPos(head, assoc || 1)!.top;
    return { row: rowTops.findIndex((t) => Math.abs(t - top) <= 2), head, assoc, empty };
  }, tops);
}

test('自动换行:选区端点在折行点时 ↓ / ↑ / PageDown 从端点所在视觉行移动,不跳过一整条视觉行', async () => {
  test.setTimeout(120_000);
  const long = Array.from({ length: 150 }, (_, i) => `w${String(i).padStart(3, '0')}`).join(' ');
  const doc = ['first', long, ...Array.from({ length: 300 }, (_, i) => `after ${i + 3}`)].join('\n');
  const { win, content } = await launch(doc);
  await waitForTestHooks(win);
  await win.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
  await expect.poll(async () => (await wrapRows(content)).starts.length).toBeGreaterThanOrEqual(4);
  const { starts, tops } = await wrapRows(content);
  const mid = async (row: number) =>
    content.evaluate((el, p) => (el as unknown as { cmTile: { root: { view: WrapView } } }).cmTile.root.view.coordsAtPos(p, 1), starts[row]! + 6);
  const rowY = (row: number) => tops[row]! + 4;
  const box = (await content.boundingBox())!;

  // 第 1 视觉行中间单击 → ⇧End(head 在折行点、属于第 1 视觉行行尾)→ ↓ 落到第 2 视觉行(对照:无选区 End 再 ↓)
  const clickMid = async () => {
    const c = (await mid(0))!;
    await win.mouse.click(c.left, c.top + 4);
  };
  await clickMid();
  await win.keyboard.press('End');
  await win.keyboard.press('ArrowDown');
  const ref = await headRow(content, tops);
  expect(ref.row).toBe(1);
  await clickMid();
  await win.keyboard.press('Shift+End');
  await expect.poll(async () => (await headRow(content, tops)).empty).toBe(false);
  await win.keyboard.press('ArrowDown');
  await expect.poll(() => headRow(content, tops)).toEqual(ref);

  // 拖选整条第 2 视觉行(正向 / 反向):↑ 落第 1 视觉行、↓ 落第 3 视觉行
  const drag = async (fromX: number, toX: number) => {
    await win.waitForTimeout(600); // 与上次松开同处按下不算成双击
    await win.mouse.move(fromX, rowY(1));
    await win.mouse.down();
    await win.mouse.move((fromX + toX) / 2, rowY(1), { steps: 3 });
    await win.mouse.move(toX, rowY(1), { steps: 3 });
    await win.mouse.up();
    await expect
      .poll(async () => {
        const { anchor, head } = await content.evaluate((el) => {
          const m = (el as unknown as { cmTile: { root: { view: { state: { selection: { main: { anchor: number; head: number } } } } } } })
            .cmTile.root.view.state.selection.main;
          return { anchor: m.anchor, head: m.head };
        });
        return [Math.min(anchor, head), Math.max(anchor, head)];
      })
      .toEqual([starts[1], starts[2]]);
  };
  const left = box.x + 2;
  // 第 2 视觉行行尾右侧一点(内容区最右可能压在滚动条上,按下无效)
  const rowEnd = (await content.evaluate(
    (el, p) => (el as unknown as { cmTile: { root: { view: WrapView } } }).cmTile.root.view.coordsAtPos(p, -1),
    starts[2]!,
  ))!;
  const right = Math.min(box.x + box.width - 20, rowEnd.left + 5);
  for (const [a, b] of [
    [left, right],
    [right, left],
  ] as const) {
    await drag(a, b);
    await win.keyboard.press('ArrowUp');
    await expect.poll(async () => (await headRow(content, tops)).row).toBe(0);
    await drag(a, b);
    await win.keyboard.press('ArrowDown');
    await expect.poll(async () => (await headRow(content, tops)).row).toBe(2);
  }

  // PageDown:⇧End 后 PageDown 与无选区 End 后 PageDown 落点相同
  const page = async (select: boolean) => {
    await win.keyboard.press('ControlOrMeta+Home');
    await content.evaluate((el) => {
      (el.closest('.cm-scroller') as HTMLElement).scrollTop = 0;
    });
    await expect.poll(() => scrollTop(content)).toBe(0);
    await clickMid();
    await win.keyboard.press(select ? 'Shift+End' : 'End');
    await win.keyboard.press('PageDown');
    await expect.poll(() => scrollTop(content)).toBeGreaterThan(100);
    return content.evaluate((el) => {
      const { head, assoc } = (el as unknown as { cmTile: { root: { view: WrapView } } }).cmTile.root.view.state.selection.main;
      return { head, assoc };
    });
  };
  const plain = await page(false);
  expect(await page(true)).toEqual(plain);
});

test('⌘D 加的匹配在视口外时滚到视口中央;在视口内不滚', async () => {
  test.setTimeout(90_000);
  const lines = Array.from({ length: 400 }, (_, i) => `row ${i + 1}`);
  lines[1] = 'needle 1';
  lines[3] = 'needle 2';
  lines[299] = 'needle 3';
  const { win, content } = await launch(lines.join('\n'));
  await select(content, 2, 0, 6);
  await win.keyboard.press('ControlOrMeta+d'); // 第 4 行在视口内:不滚
  await expect.poll(async () => (await cmRanges(content)).ranges.length).toBe(2);
  expect(await scrollTop(content)).toBe(0);
  await win.keyboard.press('ControlOrMeta+d'); // 第 300 行在视口外:居中
  await expect.poll(async () => (await cmRanges(content)).ranges.length).toBe(3);
  await expect
    .poll(() =>
      content.evaluate((el) => {
        const scroller = (el.closest('.cm-scroller') as HTMLElement).getBoundingClientRect();
        const line = [...el.querySelectorAll('.cm-line')].find((n) => n.textContent === 'needle 3');
        if (!line) return Infinity;
        const r = line.getBoundingClientRect();
        return Math.abs((r.top + r.bottom) / 2 - (scroller.top + scroller.bottom) / 2);
      }),
    )
    .toBeLessThan(30);
});

test('单击只露出一半的底部行 → 该行完整可见', async () => {
  test.setTimeout(90_000);
  const { content } = await launch();
  // 让视口底边落在某一行的正中(该行只露出上半)
  await content.evaluate((el) => {
    const scroller = el.closest('.cm-scroller') as HTMLElement;
    const box = scroller.getBoundingClientRect();
    const row = ([...el.querySelectorAll('.cm-line')] as HTMLElement[]).find((n) => n.getBoundingClientRect().bottom > box.bottom);
    if (!row) return;
    const r = row.getBoundingClientRect();
    scroller.scrollTop += (r.top + r.bottom) / 2 - box.bottom;
  });
  const partial = await content.evaluate((el) => {
    const box = (el.closest('.cm-scroller') as HTMLElement).getBoundingClientRect();
    const row = ([...el.querySelectorAll('.cm-line')] as HTMLElement[]).find((n) => {
      const r = n.getBoundingClientRect();
      return r.top < box.bottom - 2 && r.bottom > box.bottom + 2;
    });
    if (!row) return null;
    const r = row.getBoundingClientRect();
    return { text: row.textContent, x: r.left + 20, y: (r.top + box.bottom) / 2 };
  });
  expect(partial).not.toBeNull();
  await content.page().mouse.click(partial!.x, partial!.y);
  await expect
    .poll(() =>
      content.evaluate((el, text) => {
        const box = (el.closest('.cm-scroller') as HTMLElement).getBoundingClientRect();
        const row = ([...el.querySelectorAll('.cm-line')] as HTMLElement[]).find((n) => n.textContent === text)!;
        return row.getBoundingClientRect().bottom <= box.bottom + 0.5;
      }, partial!.text),
    )
    .toBe(true);
  const line = Number(partial!.text!.slice(5, 8));
  expect((await cmRanges(content)).ranges[0]!.startsWith(`${line}:`)).toBe(true);
});
