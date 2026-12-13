// TS / JS 转到定义(真实 TypeScript 语言服务进程):⌘ / Ctrl 单击与 F12 跳到另一文件、⌃- 退回;node_modules 假包;未保存修改后
// 的位置;⌘ 悬停下划线;popout 子窗里 F12。BDD: src/__tests__/editor-go-to-definition/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { explorerTreeItem, openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const isMac = process.platform === 'darwin';
const MOD = isMac ? 'Meta' : 'Control';
const BACK = isMac ? 'Control+Minus' : 'Alt+ArrowLeft';
const editors = (page: Page) => page.locator('[data-editor-panel-root] .cm-content');

const A_TS = [
  "import { helper } from './lib/b';",
  "import { fake } from 'fakepkg';",
  '',
  'export function main(): number {',
  '  fake();',
  '  return helper();',
  '}',
  '',
].join('\n');
// 两个文件互相 import(b.ts 末尾引回 a.ts)
const B_TS = [
  '// lib',
  '',
  'export function helper(): number {',
  '  return 1;',
  '}',
  '',
  "import { main } from '../a';",
  'export const loop = (): number => main();',
  '',
].join('\n');

function write(ws: string, rel: string, text: string): void {
  mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  writeFileSync(path.join(ws, rel), text);
}

// 长文件:第 100 行定义,第 110 行(同屏)与第 600 行(远处)调用;第 300 行另一个定义给 other.ts 跨文件跳;其余是注释行
const LONG_TS = Array.from({ length: 620 }, (_, i) => {
  const n = i + 1;
  if (n === 100) return 'export function visibleDef(): number { return 1; }';
  if (n === 110) return 'visibleDef();';
  if (n === 300) return 'export function farAway(): number { return 2; }';
  if (n === 600) return 'visibleDef(); // far';
  return `// pad ${n}`;
}).join('\n');
const OTHER_TS = "import { farAway } from './long';\n\nfarAway();\n";
// 4 万个函数:语言服务加载 / 检查它要一两秒(第 288 轮复现用的大工程)
const BIG_TS = Array.from({ length: 40_000 }, (_, i) => `export function f${i}(): number { return ${i}; }`).join('\n');

async function launch(extra: Record<string, string> = {}): Promise<{ app: ElectronApplication; win: Page }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui158-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui158-ws-'));
  dirs.push(ud, ws);
  write(ws, 'tsconfig.json', '{"compilerOptions":{"strict":true,"module":"esnext","moduleResolution":"bundler"}}');
  write(ws, 'a.ts', A_TS);
  write(ws, 'lib/b.ts', B_TS);
  write(ws, 'node_modules/fakepkg/package.json', '{"name":"fakepkg","types":"index.d.ts"}');
  write(ws, 'node_modules/fakepkg/index.d.ts', '/** fake package */\nexport declare function fake(): void;\n');
  for (const [rel, text] of Object.entries(extra)) write(ws, rel, text);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await waitForTestHooks(win);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openTreeItem(win, /^a\.ts$/);
  await expect(editors(win)).toContainText('return helper();', { timeout: 10_000 });
  return { app, win };
}

const scroller = (page: Page) => page.locator('[data-editor-panel-root] .cm-scroller').first();

/** 活动行(光标行)顶部相对编辑器滚动区顶部的偏移与滚动区高度。 */
async function activeLineOffset(page: Page): Promise<{ offset: number; height: number }> {
  return scroller(page).evaluate((s) => {
    const line = s.querySelector('.cm-activeLine')!.getBoundingClientRect();
    return { offset: line.top - s.getBoundingClientRect().top, height: s.clientHeight };
  });
}

/**
 * 光标所在行的行号(行号栏里当前行的数字)。限定 `.cm-lineNumbers`:断点 gutter 在行号左侧(Prec.high),同样给当前行
 * 加 cm-activeLineGutter,不限定时取到的是它(空文本)。
 */
const activeLineNumber = (page: Page) =>
  page.evaluate(() => document.querySelector('.cm-lineNumbers .cm-activeLineGutter')?.textContent ?? '');

/** 把第 line 行滚到编辑器顶部。 */
async function scrollLineToTop(page: Page, line: number): Promise<void> {
  await scroller(page).evaluate((s, n) => {
    const h = s.querySelector('.cm-line')!.getBoundingClientRect().height;
    s.scrollTop = (n - 1) * h;
  }, line);
  await page.waitForTimeout(200);
}

/** 编辑器里第一处 needle 中第 offset 个字符的屏幕坐标。 */
async function coordsOf(page: Page, needle: string, offset = 1): Promise<{ x: number; y: number }> {
  const pt = await page.locator('[data-editor-panel-root] .cm-content').first().evaluate(
    (root, [text, at]) => {
      // 高亮把一行拆成多个 span:先找含 needle 的行,再按字符偏移走该行的文本节点
      const line = [...root.querySelectorAll('.cm-line')].find((l) => l.textContent!.includes(text as string));
      if (!line) return null;
      let target = line.textContent!.indexOf(text as string) + (at as number);
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const len = n.textContent!.length;
        if (target < len) {
          const range = document.createRange();
          range.setStart(n, target);
          range.setEnd(n, target + 1);
          const r = range.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        target -= len;
      }
      return null;
    },
    [needle, offset] as const,
  );
  if (!pt) throw new Error(`text not found: ${needle}`);
  return pt;
}

async function clickAt(page: Page, needle: string, offset = 1, modifiers: ('Meta' | 'Control')[] = []): Promise<void> {
  const { x, y } = await coordsOf(page, needle, offset);
  await page.mouse.move(x, y);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.down();
  await page.mouse.up();
  for (const m of modifiers) await page.keyboard.up(m);
}

test('⌘ 单击 import 的函数 → 打开 lib/b.ts 定位到声明;⌃- 回到 a.ts;F12 跳到 node_modules 假包的 .d.ts', async () => {
  test.setTimeout(120_000);
  const { win } = await launch();
  const started = Date.now();
  await clickAt(win, 'helper();', 2, [MOD]);
  await expect(editors(win)).toContainText('// lib', { timeout: 30_000 });
  await expect(win.locator('.cm-activeLine')).toHaveText('export function helper(): number {');
  console.log(`[ui158] first cross-file jump: ${Date.now() - started}ms`);

  await win.keyboard.press(BACK);
  await expect(editors(win)).toContainText('return helper();');
  await expect(win.locator('.cm-activeLine')).toHaveText('  return helper();');

  await clickAt(win, 'fake();', 1);
  await win.keyboard.press('F12');
  await expect(editors(win)).toContainText('fake package', { timeout: 15_000 });
  await expect(win.locator('.cm-activeLine')).toHaveText('export declare function fake(): void;');
});

test('未保存的修改:b.ts 插入空行不保存,a.ts 里 F12 跳到移动后的行', async () => {
  test.setTimeout(120_000);
  const { win } = await launch();
  await explorerTreeItem(win, /^lib$/).click();
  await openTreeItem(win, /^b\.ts$/);
  await expect(editors(win)).toContainText('// lib', { timeout: 10_000 });
  await clickAt(win, '// lib', 0);
  await win.keyboard.press('ControlOrMeta+Home');
  for (let i = 0; i < 5; i++) await win.keyboard.press('Enter');
  await openTreeItem(win, /^a\.ts$/);
  await expect(editors(win)).toContainText('return helper();');
  await clickAt(win, 'helper();', 2);
  await win.keyboard.press('F12');
  await expect(editors(win)).toContainText('// lib', { timeout: 30_000 });
  await expect(win.locator('.cm-activeLine')).toHaveText('export function helper(): number {');
  expect(await activeLineNumber(win)).toBe('8');
});

test('按住 ⌘ 悬停在可跳转的标识符上 → 下划线;松开 → 消失', async () => {
  test.setTimeout(120_000);
  const { win } = await launch();
  await clickAt(win, 'export function main', 0);
  const { x, y } = await coordsOf(win, 'helper();', 2);
  await win.keyboard.down(MOD);
  await win.mouse.move(x - 1, y);
  await win.mouse.move(x, y);
  await expect(win.locator('.cm-definition-link')).toHaveText('helper', { timeout: 30_000 });
  await win.keyboard.up(MOD);
  await expect(win.locator('.cm-definition-link')).toHaveCount(0);
});

test('popout 子窗里 F12 → 在子窗的编辑器组打开定义', async () => {
  test.setTimeout(120_000);
  const { app, win } = await launch();
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => app.windows().length, { timeout: 15_000 }).toBe(2);
  const child = app.windows().find((w) => w !== win)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(editors(child)).toContainText('return helper();', { timeout: 10_000 });
  const cdp = await child.context().newCDPSession(child);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await child.bringToFront();
  await clickAt(child, 'helper();', 2);
  await child.keyboard.press('F12');
  await expect(editors(child)).toContainText('// lib', { timeout: 30_000 });
  await expect(child.locator('.cm-activeLine')).toHaveText('export function helper(): number {');
});

// 第 288 轮 B 组:大工程里应答要一两秒,F12 后立即移开光标 / 继续键入,结果到了仍跳走(VSCode EditorStateCancellationTokenSource 取消)
const twice = (key: string) => async (p: Page) => {
  await p.keyboard.press(key);
  await p.keyboard.press(key);
};
for (const [name, act, expectLine, undo] of [
  ['移动光标', twice('ArrowDown'), '8', twice('ArrowUp')],
  ['键入', async (p: Page) => p.keyboard.type('zz'), '6', twice('Backspace')],
] as const) {
  test(`大工程:F12 后立即${name} → 迟到的结果不跳转`, async () => {
    test.setTimeout(120_000);
    const { win } = await launch({ 'big.ts': BIG_TS });
    await clickAt(win, 'helper();', 2);
    await win.keyboard.press('F12');
    await act(win);
    await win.waitForTimeout(8_000); // 远超应答所需(修复前 1 秒左右即跳到 lib/b.ts)
    await expect(editors(win)).not.toContainText('// lib');
    await expect(editors(win)).toContainText('export function main');
    expect(await activeLineNumber(win)).toBe(expectLine);
    // 对照:光标回到 helper 上、状态不再变时 F12 照常跳转
    await undo(win);
    await win.keyboard.press('F12');
    await expect(editors(win)).toContainText('// lib', { timeout: 30_000 });
  });
}

// 第 288 轮 B 组:VSCode 转到定义 NearTopIfOutsideViewport —— 定义在视口内不滚,在外滚到靠上(此前总居中)
test('F12:同文件定义在视口内 → 不滚动', async () => {
  test.setTimeout(120_000);
  const { win } = await launch({ 'long.ts': LONG_TS });
  await openTreeItem(win, /^long\.ts$/);
  await expect(editors(win)).toContainText('// pad 1', { timeout: 10_000 });
  await scrollLineToTop(win, 95);
  await clickAt(win, 'visibleDef();', 2);
  const before = await scroller(win).evaluate((s) => s.scrollTop);
  await win.keyboard.press('F12');
  await expect(win.locator('.cm-activeLine')).toHaveText('export function visibleDef(): number { return 1; }', { timeout: 30_000 });
  await win.waitForTimeout(300);
  expect(await scroller(win).evaluate((s) => s.scrollTop)).toBe(before);
});

test('F12:同文件定义在视口外 → 滚到靠上(不居中);跨文件打开后同样靠上', async () => {
  test.setTimeout(120_000);
  const { win } = await launch({ 'long.ts': LONG_TS, 'other.ts': OTHER_TS });
  await openTreeItem(win, /^long\.ts$/);
  await expect(editors(win)).toContainText('// pad 1', { timeout: 10_000 });
  await scrollLineToTop(win, 590);
  await clickAt(win, 'visibleDef(); // far', 2);
  await win.keyboard.press('F12');
  await expect(win.locator('.cm-activeLine')).toHaveText('export function visibleDef(): number { return 1; }', { timeout: 30_000 });
  await win.waitForTimeout(300);
  const far = await activeLineOffset(win);
  expect(far.offset).toBeGreaterThan(0);
  expect(far.offset).toBeLessThan(far.height * 0.4); // 居中约在 0.5

  await openTreeItem(win, /^other\.ts$/);
  await expect(editors(win)).toContainText("import { farAway } from './long';", { timeout: 10_000 });
  await clickAt(win, 'farAway();', 2);
  await win.keyboard.press('F12');
  await expect(win.locator('.cm-activeLine')).toHaveText('export function farAway(): number { return 2; }', { timeout: 30_000 });
  await win.waitForTimeout(300);
  const cross = await activeLineOffset(win);
  expect(cross.offset).toBeGreaterThan(0);
  expect(cross.offset).toBeLessThan(cross.height * 0.4);
});

// 第 289 轮 A1:VSCode revealRangeNearTopIfOutsideViewport 横向照常 reveal(revealHorizontal = true)—— 定义行在视口内、
// 但在屏幕右侧之外(约第 2400 列,不自动换行)→ 横向滚到可见,竖直不动
const WIDE_TS = [
  '// wide',
  `export const ${Array.from({ length: 220 }, (_, i) => `p${i} = ${i}`).join(', ')}, wideTarget = 1;`,
  '',
  'wideTarget;',
  '',
].join('\n');

test('F12:定义在可见行上但在屏幕右侧之外 → 横向滚到可见,竖直不滚', async () => {
  test.setTimeout(120_000);
  const { win } = await launch({ 'wide.ts': WIDE_TS });
  await openTreeItem(win, /^wide\.ts$/);
  await expect(editors(win)).toContainText('// wide', { timeout: 10_000 });
  await clickAt(win, 'wideTarget;', 2);
  const before = await scroller(win).evaluate((s) => ({ top: s.scrollTop, left: s.scrollLeft }));
  expect(before.left).toBe(0);
  await win.keyboard.press('F12');
  await expect(win.locator('.cm-activeLine')).toContainText('wideTarget = 1;', { timeout: 30_000 });
  await win.waitForTimeout(300);
  const target = await coordsOf(win, 'wideTarget = 1', 0);
  const box = await scroller(win).evaluate((s) => {
    const r = s.getBoundingClientRect();
    return { left: r.left, right: r.left + s.clientWidth, top: s.scrollTop };
  });
  expect(target.x).toBeGreaterThan(box.left);
  expect(target.x).toBeLessThan(box.right);
  expect(box.top).toBe(before.top);
});

// 第 288 轮 B 组:VSCode clickLinkGesture onDidScrollChange → _resetHandler
test('按住 ⌘ 悬停出现下划线后滚动编辑器 → 下划线消失', async () => {
  test.setTimeout(120_000);
  const { win } = await launch({ 'long.ts': LONG_TS });
  await openTreeItem(win, /^long\.ts$/);
  await expect(editors(win)).toContainText('// pad 1', { timeout: 10_000 });
  await scrollLineToTop(win, 95);
  await clickAt(win, '// pad 96', 0);
  const { x, y } = await coordsOf(win, 'visibleDef();', 2);
  await win.keyboard.down(MOD);
  await win.mouse.move(x - 1, y);
  await win.mouse.move(x, y);
  await expect(win.locator('.cm-definition-link')).toHaveText('visibleDef', { timeout: 30_000 });
  await scroller(win).evaluate((s) => {
    s.scrollTop += 200; // 鼠标下方换成注释行(无定义);带下划线的行仍在渲染范围内
  });
  await win.waitForTimeout(1_000);
  expect(await win.locator('.cm-definition-link').count()).toBe(0);
  await win.keyboard.up(MOD);
});
