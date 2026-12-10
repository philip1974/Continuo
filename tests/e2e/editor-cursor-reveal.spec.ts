// 编辑器光标移动与视口(第 323 轮 B 组):有选区时 ↓ 落到选区终点下一行、PageDown 一次翻页(⇧↓ 照旧扩选);⌘D 加的匹配在视口外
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
