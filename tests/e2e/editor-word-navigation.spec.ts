// 按词移动 / 选择对齐 VSCode:mac ⌥← / ⌥→ / ⌥⇧→(Windows / Linux Ctrl+…)跳过紧跟普通字符的单个分隔符(`foo.bar` 不在 `.`
// 两侧各停一次)。真实键盘走 CodeMirror 键表。BDD: src/__tests__/editor-word-navigation/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const LINE = 'foo.bar baz_qux(a)';
const WORD = process.platform === 'darwin' ? 'Alt' : 'Control';

async function launch(): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'wordnav-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'wordnav-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), `${LINE}\n${LINE}`);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await openTreeItem(win, /^a\.ts$/);
  await expect(win.locator('.cm-content')).toContainText('baz_qux', { timeout: 10_000 });
  await win.locator('.cm-content').click();
  return win;
}

const lines = (win: Page): Promise<string[]> => win.locator('.cm-content').first().locator('.cm-line').allTextContents();

test('⌥→ / ⌥← / ⌥⇧→ 跳过单个分隔符,停法同 VSCode', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  // ⌥⇧→ ×2 从行首选到 `foo.bar`(旧行为停在 `foo` 与 `foo.`)
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press(`${WORD}+Shift+ArrowRight`);
  await win.keyboard.press(`${WORD}+Shift+ArrowRight`);
  await win.keyboard.type('X');
  await expect.poll(() => lines(win)).toEqual(['X baz_qux(a)', LINE]);
  // ⌥← ×2 从文末停 `(|a)`、`|baz_qux`(旧行为停 `(a|)`、`(|a)`)
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.press(`${WORD}+ArrowLeft`);
  await win.keyboard.press(`${WORD}+ArrowLeft`);
  await win.keyboard.type('#');
  await expect.poll(() => lines(win)).toEqual(['X baz_qux(a)', 'foo.bar #baz_qux(a)']);
  // ⌥→ ×2 从行首停 `foo|`、`foo.bar|`(旧行为停 `foo|`、`foo.|`)
  await win.keyboard.press('Home');
  await win.keyboard.press(`${WORD}+ArrowRight`);
  await win.keyboard.press(`${WORD}+ArrowRight`);
  await win.keyboard.type('!');
  await expect.poll(() => lines(win)).toEqual(['X baz_qux(a)', 'foo.bar! #baz_qux(a)']);
});

/** 含 text 的那一行里 sub 第 k 个字符的中心点(屏幕坐标)。 */
async function charCenter(win: Page, text: string, sub: string, k: number): Promise<{ x: number; y: number }> {
  return win
    .locator('.cm-content .cm-line', { hasText: text })
    .first()
    .evaluate(
      (el, [s, i]) => {
        const nodes: [Text, number][] = [];
        let acc = '';
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
          nodes.push([n, acc.length]);
          acc += n.data;
        }
        const target = acc.indexOf(s as string) + (i as number);
        for (const [n, start] of nodes) {
          if (target < start + n.data.length) {
            const r = document.createRange();
            r.setStart(n, target - start);
            r.setEnd(n, target - start + 1);
            const b = r.getBoundingClientRect();
            return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
          }
        }
        throw new Error(`no ${s as string} in line`);
      },
      [sub, k] as const,
    );
}

test('双击选词按 VSCode wordSeparators:css background-color / js $foo / a·b / 中文，测试', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'wordsel-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'wordsel-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.css'), 'a { background-color: red; }\n');
  writeFileSync(path.join(ws, 'b.js'), 'const $foo = 1;\n');
  writeFileSync(path.join(ws, 'c.txt'), 'x a·b y\n中文，测试 abc\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');

  const cases: [file: RegExp, line: string, sub: string, k: number, expected: string][] = [
    [/^a\.css$/, 'background-color', 'background', 3, 'a { #-color: red; }'],
    [/^b\.js$/, '$foo', 'foo', 1, 'const $# = 1;'],
    [/^c\.txt$/, 'a·b', 'a·b', 0, 'x # y'],
    [/^c\.txt$/, '中文', '中文', 0, '# abc'],
  ];
  for (const [file, line, sub, k, expected] of cases) {
    await openTreeItem(win, file);
    await expect(win.locator('.cm-content .cm-line', { hasText: line }).first()).toBeVisible({ timeout: 10_000 });
    const p = await charCenter(win, line, sub, k);
    await win.mouse.dblclick(p.x, p.y);
    await win.keyboard.type('#');
    await expect(win.locator('.cm-content .cm-line', { hasText: expected }).first()).toHaveText(expected);
  }
});
