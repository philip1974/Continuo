// 常用编辑器命令进命令注册表(VSCode 同名命令):⌘L 选中行、⇧⌘Enter 编辑器内在上方插入行而终端内仍切换缩放、改键后新键生效
// 旧键失效、命令面板执行「切换行注释」;多选区注释各自判断、mac ⌃T(代码编辑器与 Markdown 代码块)。BDD: src/__tests__/editor-text-commands/
// 括号匹配高亮的取舍(两侧都贴着取右边、非代码区不高亮)。BDD: src/__tests__/editor-bracket-matching/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { EDITOR_MODE_EDIT, TERMINAL_PANEL_TAB, editorModeButton } from './helpers/editor';
import { openTreeItem } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { commandPaletteInput, COMMAND_LIST } from './helpers/palette';
import { cmRanges } from './helpers/codemirror';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const DOC = 'one\ntwo\nthree';

/** loaded:载入后可见的文字(缺省末行;长文档末行不在视口内,传开头的)。 */
async function launch(doc = DOC, loaded = doc.slice(doc.lastIndexOf('\n') + 1)): Promise<Page> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui100b-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui100b-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'a.ts'), doc);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  // 关掉 Playwright 的焦点模拟:按真实焦点断言
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await openTreeItem(win, /^a\.ts$/);
  await expect(win.locator('.cm-content')).toContainText(loaded, { timeout: 10_000 });
  await win.locator('.cm-content').click();
  await win.keyboard.press('ControlOrMeta+Home');
  await expect(win.locator('.cm-activeLine')).toHaveText(doc.slice(0, doc.indexOf('\n')));
  return win;
}

test('括号匹配高亮按 VSCode:两侧都贴着括号取右边;注释 / 字符串里的括号不高亮', async () => {
  test.setTimeout(90_000);
  const win = await launch('f(g(x))\na(x)(y)\n// call f(x) now\nconst s = "a(b)";');
  const content = win.locator('.cm-content').first();
  // 光标移到第 line 行(1 起)第 col 列(0 起),返回高亮括号的文档位置
  const highlightedAt = async (line: number, col: number): Promise<number[]> => {
    await win.keyboard.press('ControlOrMeta+Home');
    for (let i = 1; i < line; i++) await win.keyboard.press('ArrowDown');
    await win.keyboard.press('Home');
    for (let i = 0; i < col; i++) await win.keyboard.press('ArrowRight');
    await expect.poll(async () => (await cmRanges(content)).ranges).toEqual([`${line}:${col}`]);
    return content.evaluate((el) => {
      const view = (el as unknown as { cmTile: { root: { view: { posAtDOM(n: Node, o: number): number } } } }).cmTile.root.view;
      return [...el.querySelectorAll('.cm-matchingBracket')].map((n) => view.posAtDOM(n, 0));
    });
  };
  expect(await highlightedAt(1, 6)).toEqual([1, 6]); // f(g(x)|) → 外层 f(…)
  expect(await highlightedAt(2, 4)).toEqual([12, 14]); // a(x)|(y) → (y)
  expect(await highlightedAt(3, 10)).toEqual([]); // // call f(|x) now
  expect(await highlightedAt(4, 13)).toEqual([]); // const s = "a(|b)";
});

const lines = (win: Page): Promise<string[]> =>
  win.locator('.cm-content').first().locator('.cm-line').allTextContents();
const visibleEditors = (win: Page): Promise<number> =>
  win.evaluate(
    () =>
      [...document.querySelectorAll('.cm-editor')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && el.checkVisibility({ visibilityProperty: true });
      }).length,
  );
const focusIn = (win: Page): Promise<'terminal' | 'editor' | 'other'> =>
  win.evaluate(() => {
    const el = document.activeElement;
    if (el?.closest('.xterm')) return 'terminal';
    if (el?.closest('.cm-editor')) return 'editor';
    return 'other';
  });

test('⌘L 选中整行(再按向下扩展一行),接着键入替换所选行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+l');
  await win.keyboard.press('ControlOrMeta+l');
  await win.keyboard.type('X');
  await expect.poll(() => lines(win)).toEqual(['Xthree']);
});

test('⇧⌘Enter:编辑器里在上方插入行;终端里仍切换终端缩放', async () => {
  test.setTimeout(120_000);
  const win = await launch();
  // 先拆分编辑器(两个组),缩放终端所在组时另一组被挡住,可观察
  await win.keyboard.press('ControlOrMeta+Backslash');
  await expect.poll(() => visibleEditors(win)).toBe(2);
  await expect.poll(() => focusIn(win)).toBe('editor');
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('ArrowDown'); // 光标到 two
  await win.keyboard.press('ControlOrMeta+Shift+Enter');
  await win.keyboard.type('Z');
  await expect.poll(() => lines(win)).toEqual(['one', 'Z', 'two', 'three']);
  // ⌘Enter:在下方插入行
  await win.keyboard.press('ControlOrMeta+Enter');
  await win.keyboard.type('Y');
  await expect.poll(() => lines(win)).toEqual(['one', 'Z', 'Y', 'two', 'three']);
  expect(await visibleEditors(win)).toBe(2); // 编辑器里没有触发缩放

  // 新建终端并获焦 → ⇧⌘Enter 切换缩放(另一组的编辑器被挡住),再按恢复;正文不变
  await win.keyboard.press('Control+Backquote');
  await expect(win.getByRole('tab', { name: TERMINAL_PANEL_TAB })).toHaveCount(1, {
    timeout: 20_000,
  });
  await expect.poll(() => focusIn(win), { timeout: 15_000 }).toBe('terminal');
  await expect.poll(() => visibleEditors(win)).toBe(1);
  await win.keyboard.press('ControlOrMeta+Shift+Enter');
  await expect.poll(() => visibleEditors(win)).toBe(0);
  await win.keyboard.press('ControlOrMeta+Shift+Enter');
  await expect.poll(() => visibleEditors(win)).toBe(1);
  expect(await lines(win)).toEqual(['one', 'Z', 'Y', 'two', 'three']);
});

test('把「切换行注释」改到 ⇧⌘Y:新键生效,旧键 ⌘/ 不再注释', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+Slash');
  await expect.poll(() => lines(win)).toEqual(['// one', 'two', 'three']);
  await win.keyboard.press('ControlOrMeta+Slash');
  await expect.poll(() => lines(win)).toEqual(['one', 'two', 'three']);

  await win.evaluate(() =>
    globalThis.__continuoTest!.setHotkey('editor.action.commentLine', 'mod+shift+y'),
  );
  await win.locator('.cm-content').click();
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('ControlOrMeta+Slash');
  await win.keyboard.press('ControlOrMeta+Shift+y');
  await expect.poll(() => lines(win)).toEqual(['// one', 'two', 'three']);
});

test('德语布局 ⇧⌘7(打出 /)切换行注释(VSCode mac_de_ch 把 ⌘/ 解析为 ⇧⌘7)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  // 不改系统键盘布局:CDP 直接派发德语布局下 ⇧⌘7 的按键(e.key '/'、e.code Digit7)
  const cdp = await win.context().newCDPSession(win);
  const germanShiftCmd7 = async (): Promise<void> => {
    const base = { modifiers: 4 | 8, key: '/', code: 'Digit7', windowsVirtualKeyCode: 55, nativeVirtualKeyCode: 55 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  await germanShiftCmd7();
  await expect.poll(() => lines(win)).toEqual(['// one', 'two', 'three']);
  await germanShiftCmd7();
  await expect.poll(() => lines(win)).toEqual(['one', 'two', 'three']);
});

test('命令面板执行「切换行注释」:注释当前行,焦点回到编辑器', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+Shift+p');
  const input = commandPaletteInput(win);
  await expect(input).toBeVisible();
  await input.fill('Toggle Line Comment');
  await expect(
    win.getByRole('listbox', { name: COMMAND_LIST }).getByRole('option').first(),
  ).toContainText(/(切换行注释|Toggle Line Comment|줄 주석 설정\/해제)/);
  await win.keyboard.press('Enter');
  await expect(input).toBeHidden();
  await expect.poll(() => lines(win)).toEqual(['// one', 'two', 'three']);
  await expect.poll(() => focusIn(win)).toBe('editor');
  // 焦点确在编辑器:接着输入进正文
  await win.keyboard.press('End');
  await win.keyboard.type('!');
  await expect.poll(() => lines(win)).toEqual(['// one!', 'two', 'three']);
});

test('⌘U 光标撤销:打字后不撤文字;只把光标退回上一个位置', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press('End');
  await win.keyboard.type('XY');
  await win.keyboard.press('ControlOrMeta+u');
  await win.keyboard.type('Q');
  await expect.poll(() => lines(win)).toEqual(['one', 'twoXYQ', 'three']);
  // 移动光标后 ⌘U 回到移动前的位置
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('ControlOrMeta+u');
  await win.keyboard.type('Z');
  await expect.poll(() => lines(win)).toEqual(['one', 'twoXYQZ', 'three']);
});

test('⌥⌘↓ / ⌥ 单击加光标后 Esc 回到原光标(主光标不变)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  // 键入后可能弹出补全,Esc 先关补全:按两次(第二次单光标时 no-op)
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  await win.keyboard.type('#');
  await expect.poll(() => lines(win)).toEqual(['#one', '#two', 'three']);
  await win.keyboard.press('Escape');
  await win.keyboard.press('Escape');
  await win.keyboard.type('%');
  await expect.poll(() => lines(win)).toEqual(['#%one', '#two', 'three']);
  // ⌥ 单击 three 行添加光标,Esc 后仍在 one 行
  await win.locator('.cm-content .cm-line').nth(2).click({ modifiers: ['Alt'] });
  await expect(win.locator('.cm-content').first().locator('xpath=..').locator('.cm-cursor')).toHaveCount(2);
  await win.keyboard.press('Escape');
  await win.keyboard.type('@');
  await expect.poll(() => lines(win)).toEqual(['#%@one', '#two', 'three']);
});

test('主光标在末行、⌥ 单击在首行加光标后 ⌥↑:末行上移,首行光标原地保留(VSCode MoveLinesCommand)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+End'); // 主光标在 three 行尾
  await win.locator('.cm-content .cm-line').nth(0).click({ modifiers: ['Alt'], position: { x: 1, y: 5 } });
  await expect(win.locator('.cm-content').first().locator('xpath=..').locator('.cm-cursor')).toHaveCount(2);
  await win.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => lines(win)).toEqual(['one', 'three', 'two']);
  await win.keyboard.type('X');
  await expect.poll(() => lines(win)).toEqual(['Xone', 'threeX', 'two']);
});

/** 第一个编辑器:主选区光标端是否在滚动区可见范围内;第 1 行文本。 */
const headState = (win: Page): Promise<{ visible: boolean; line1: string }> =>
  win.locator('.cm-content').first().evaluate((el) => {
    type V = {
      state: { selection: { main: { head: number } }; doc: { line(n: number): { text: string } } };
      scrollDOM: HTMLElement;
      coordsAtPos(p: number): { top: number; bottom: number } | null;
    };
    const view = (el as unknown as { cmTile: { root: { view: V } } }).cmTile.root.view;
    const c = view.coordsAtPos(view.state.selection.main.head);
    const r = view.scrollDOM.getBoundingClientRect();
    return { visible: c !== null && c.top >= r.top - 1 && c.bottom <= r.bottom + 1, line1: view.state.doc.line(1).text };
  });
const LONG_DOC = Array.from({ length: 200 }, (_, i) => `line${i + 1}`).join('\n');

test('⌘L 连按 80 次把选区扩到视口外:编辑器跟着滚,选区光标端可见(VSCode revealAllCursors)', async () => {
  test.setTimeout(90_000);
  const win = await launch(LONG_DOC, 'line10');
  for (let i = 0; i < 80; i++) await win.keyboard.press('ControlOrMeta+l');
  await expect.poll(() => cmRanges(win.locator('.cm-content').first()).then((r) => r.ranges)).toEqual(['1:0->81:0']);
  await expect.poll(() => headState(win).then((s) => s.visible)).toBe(true);
});

test('光标滚出视口后 ⌘/ 与 ⇧⌥A:改动光标所在行并滚回光标(VSCode _executeEdit revealAll)', async () => {
  test.setTimeout(90_000);
  const win = await launch(LONG_DOC, 'line10');
  // 每次重试都重新滚:launch 末尾 ⌘Home 的「光标滚入视口」在下一帧 measure 里才执行,先写的 scrollTop 会被它拉回顶部
  const scrollAway = async (): Promise<void> => {
    await expect
      .poll(async () => {
        await win.locator('.cm-scroller').first().evaluate((el) => void (el.scrollTop = el.scrollHeight));
        return headState(win).then((s) => s.visible);
      })
      .toBe(false);
  };
  await scrollAway();
  await win.keyboard.press('ControlOrMeta+Slash');
  await expect.poll(() => headState(win)).toEqual({ visible: true, line1: '// line1' });
  await scrollAway();
  await win.keyboard.press('Shift+Alt+a');
  await expect.poll(() => headState(win).then((s) => s.line1)).toContain('/*');
  await expect.poll(() => headState(win).then((s) => s.visible)).toBe(true);
});

test('⌘⌫ 选中 world:删从行首到选区末尾,得空行(VSCode deleteAllLeft)', async () => {
  test.skip(process.platform !== 'darwin', '⌘⌫ 只在 mac 绑定');
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.press('Enter');
  await win.keyboard.insertText('hello world');
  await win.keyboard.press('Shift+Alt+ArrowLeft');
  await win.keyboard.press('Meta+Backspace');
  await expect.poll(() => lines(win)).toEqual(['one', 'two', 'three', '']);
});

test('有选区时 ⌥⌘↓:整个选区平移到下一行(VSCode translateDown),键入同时替换两处', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('Shift+ArrowRight');
  await win.keyboard.press('Shift+ArrowRight');
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  await win.keyboard.type('X');
  await expect.poll(() => lines(win)).toEqual(['Xe', 'Xo', 'three']);
});

test('⌥⌘↓ 把光标加进折叠区:展开该折叠,键入落在看得见的行(VSCode revealCursor)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('x;\nfunction f() {\n  a;\n  b;\n}\ny;');
  await expect.poll(() => lines(win)).toEqual(['x;', 'function f() {', '  a;', '  b;', '}', 'y;']);
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+BracketLeft' : 'Control+Shift+BracketLeft');
  await expect(win.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  await expect(win.locator('.cm-foldPlaceholder')).toHaveCount(0);
  await win.keyboard.type('Z');
  await expect.poll(() => lines(win)).toEqual(['Zx;', 'Zfunction f() {', 'Z  a;', '  b;', '}', 'y;']);
});

test('行首是全角空格:⌘] 在它前面加缩进、不删它;⌘[ 不动它(VSCode 只认空格与 tab 为缩进)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.type('a');
  await win.keyboard.press('Enter');
  await win.keyboard.insertText('　中文');
  await expect.poll(() => lines(win)).toEqual(['a', '　中文']);
  const [indent, outdent] = process.platform === 'darwin' ? ['Meta+BracketRight', 'Meta+BracketLeft'] : ['Control+BracketRight', 'Control+BracketLeft'];
  await win.keyboard.press(indent);
  await expect.poll(async () => (await lines(win))[1]).toMatch(/^ {2,8}　中文$/);
  await win.keyboard.press(outdent);
  await win.keyboard.press(outdent);
  await expect.poll(() => lines(win)).toEqual(['a', '　中文']);
});

test('⌘/ 混合缩进(tab 与 4 空格)全选:按可见列在两行缩进之后对齐插入(VSCode _normalizeInsertionPoint)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('\tfoo();\n    bar();');
  await expect.poll(() => lines(win)).toEqual(['\tfoo();', '    bar();']);
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.press('ControlOrMeta+Slash');
  await expect.poll(() => lines(win)).toEqual(['\t// foo();', '    // bar();']);
});

test('先选中文字再 ⌘D:不区分大小写(按查找控件默认选项)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.type('Foo foo FOO');
  await win.keyboard.press('Home');
  for (let i = 0; i < 3; i++) await win.keyboard.press('Shift+ArrowRight');
  await win.keyboard.press('ControlOrMeta+d');
  await win.keyboard.press('ControlOrMeta+d');
  await win.keyboard.type('X');
  await expect.poll(() => lines(win)).toEqual(['X X X']);
});

test('⌘D 选中两个 foo 后 ⇧⌘L / ⌘F2:选中全部 4 个,主选区仍是第一个(VSCode selectAll 不限选区数)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const content = win.locator('.cm-content').first();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('foo x foo y foo z foo');
  const all = { ranges: ['1:0->1:3', '1:6->1:9', '1:12->1:15', '1:18->1:21'], main: 0 };
  for (const key of ['ControlOrMeta+Shift+l', 'ControlOrMeta+F2']) {
    await win.keyboard.press('Escape');
    await win.keyboard.press('ControlOrMeta+Home');
    await win.keyboard.press('ArrowRight');
    await win.keyboard.press('ControlOrMeta+d');
    await win.keyboard.press('ControlOrMeta+d');
    await expect.poll(() => cmRanges(content)).toEqual({ ranges: ['1:0->1:3', '1:6->1:9'], main: 0 });
    await win.keyboard.press(key);
    await expect.poll(() => cmRanges(content), key).toEqual(all);
  }
});

test('⌥⌘↓ 两行空光标 ⇧⌘L:按主光标所在单词选中全部 3 个,键入同时替换', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const content = win.locator('.cm-content').first();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('foo x\nfoo y\nfoo z');
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('ArrowRight');
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  await expect.poll(() => cmRanges(content)).toEqual({ ranges: ['1:1', '2:1'], main: 0 });
  await win.keyboard.press('ControlOrMeta+Shift+l');
  await expect.poll(() => cmRanges(content)).toEqual({ ranges: ['1:0->1:3', '2:0->2:3', '3:0->3:3'], main: 0 });
  await win.keyboard.type('X');
  await expect.poll(() => lines(win)).toEqual(['X x', 'X y', 'X z']);
});

test('⌘D 非空选区与空光标混合:只把空光标扩成单词,选中的 foo bar 不变(VSCode _expandEmptyToWord)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const content = win.locator('.cm-content').first();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('foo bar\nbaz qux');
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('Shift+End');
  const p = await charPoint(win, 1, 1);
  await win.keyboard.down('Alt');
  await win.mouse.click(p.x, p.y);
  await win.keyboard.up('Alt');
  await expect.poll(async () => (await cmRanges(content)).ranges.length).toBe(2);
  await win.keyboard.press('ControlOrMeta+d');
  await expect.poll(() => cmRanges(content)).toEqual({ ranges: ['1:0->1:7', '2:0->2:3'], main: 0 });
});

test('⌘Enter 从空行选到下一行中间:在光标端那一行下方插入,不删选中的正文(VSCode lineInsertAfter)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('Enter');
  await win.keyboard.press('ArrowUp'); // 光标在新的空行
  await win.keyboard.press('Shift+ArrowDown');
  await win.keyboard.press('Shift+ArrowRight');
  await win.keyboard.press('Shift+ArrowRight');
  await win.keyboard.press('ControlOrMeta+Enter');
  await win.keyboard.type('Q');
  await expect.poll(() => lines(win)).toEqual(['', 'one', 'Q', 'two', 'three']);
});

test('撤销按编辑类型断开:打字后马上退格 ⌘Z 恢复打的字;打字后马上 ⇧⌘K ⌘Z 只恢复行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.type('abc');
  await win.keyboard.press('Backspace');
  await expect.poll(() => lines(win)).toEqual(['abone', 'two', 'three']);
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lines(win)).toEqual(['abcone', 'two', 'three']);
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lines(win)).toEqual(['one', 'two', 'three']);
  await win.keyboard.type('X');
  await win.keyboard.press('ControlOrMeta+Shift+k');
  await expect.poll(() => lines(win)).toEqual(['two', 'three']);
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lines(win)).toEqual(['Xone', 'two', 'three']);
});

test('回车后接着打字:⌘Z 一次撤掉回车与打的字(VSCode EnterOperation 之前断开、之后合并)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.type('abc');
  await win.keyboard.press('Escape'); // 收起可能弹出的补全,回车不接受补全
  await win.keyboard.press('End');
  await win.keyboard.press('Enter');
  await win.keyboard.type('def');
  await win.keyboard.press('Escape');
  await expect.poll(() => lines(win)).toEqual(['abcone', 'def', 'two', 'three']);
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lines(win)).toEqual(['abcone', 'two', 'three']);
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lines(win)).toEqual(['one', 'two', 'three']);
});

// 第 276 轮 B 组:重做后的光标是编辑完成时的光标(VSCode SingleModelEditStackElement.redo → afterCursorState)
test('输入 ( 自动闭合后 ⌘Z → ⇧⌘Z,接着打字落在括号中间', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('End');
  await win.keyboard.type('f');
  await win.keyboard.press('Escape'); // 收起可能弹出的补全
  await win.keyboard.type('(');
  await expect.poll(() => lines(win)).toEqual(['onef()', 'two', 'three']);
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lines(win)).toEqual(['onef', 'two', 'three']);
  await win.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => lines(win)).toEqual(['onef()', 'two', 'three']);
  await win.keyboard.type('x');
  await expect.poll(() => lines(win)).toEqual(['onef(x)', 'two', 'three']);
});

test('行尾 ⇧⌘K 后打字,⌘Z 两次 → ⇧⌘Z,接着打字落在删除后光标处(行尾)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('End');
  await win.keyboard.press('ControlOrMeta+Shift+k');
  await win.keyboard.type('X');
  await expect.poll(() => lines(win)).toEqual(['twoX', 'three']);
  await win.keyboard.press('ControlOrMeta+z');
  await win.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => lines(win)).toEqual(['one', 'two', 'three']);
  await win.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => lines(win)).toEqual(['two', 'three']);
  await win.keyboard.type('Y');
  await expect.poll(() => lines(win)).toEqual(['twoY', 'three']);
});

// 第 259 轮 B 组 1 / 2 / 5:多选区的注释各自判断(VSCode 每个选区各建一个注释命令);mac ⌃T 照 VSCode transposeLetters
test('⌘/ 多光标:已注释的第 1 行去注释、第 3 行加注释(不再把第 1 行再注释一层)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+Slash');
  await expect.poll(() => lines(win)).toEqual(['// one', 'two', 'three']);
  await win.locator('.cm-content .cm-line').nth(2).click({ modifiers: ['Alt'] });
  await expect.poll(() => cmRanges(win.locator('.cm-content').first()).then((r) => r.ranges.length)).toBe(2);
  await win.keyboard.press('ControlOrMeta+Slash');
  await expect.poll(() => lines(win)).toEqual(['one', 'two', '// three']);
});

test('⇧⌥A 选中 `/* a */` 与 `b`:前者去注释、后者加注释', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('/* a */\nb');
  await expect.poll(() => lines(win)).toEqual(['/* a */', 'b']);
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('Shift+End');
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown'); // 选区平移到下一行:选中 b
  await expect.poll(() => cmRanges(win.locator('.cm-content').first()).then((r) => r.ranges)).toEqual(['1:0->1:7', '2:0->2:1']);
  await win.keyboard.press('Shift+Alt+a');
  await expect.poll(() => lines(win)).toEqual(['a', '/* b */']);
});

test('mac ⌃T 两行行尾各一光标:对调各自行尾前两个字符(不再把末字符与换行对调)', async () => {
  test.skip(process.platform !== 'darwin', '⌃T 只在 mac 绑定');
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('ab\ncd\n');
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('End');
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  await expect.poll(() => cmRanges(win.locator('.cm-content').first()).then((r) => r.ranges)).toEqual(['1:2', '2:2']);
  await win.keyboard.press('Control+t');
  await expect.poll(() => lines(win)).toEqual(['ba', 'dc', '']);
  // 行中间对调两侧字符(同前)
  await win.keyboard.press('Escape');
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('ArrowRight');
  await win.keyboard.press('Control+t');
  await expect.poll(() => lines(win)).toEqual(['ab', 'dc', '']);
  // 文档末尾同行尾(同前)
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('xy\nab');
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.press('Control+t');
  await expect.poll(() => lines(win)).toEqual(['xy', 'ba']);
});

// 第 333 轮审计 B 组:mac ⌃O = VSCode lineBreakInsert(同回车自动缩进 / 括号间展开,光标不动;此前 splitLine 只插裸换行)
test('mac ⌃O:新行带缩进、{|} 之间展开成三行,光标留在原处', async () => {
  test.skip(process.platform !== 'darwin', '⌃O 只在 mac 绑定');
  test.setTimeout(90_000);
  const win = await launch('function f() {\n    foo();bar();\n}\nfunction g() {}', 'function g() {}');
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press('End');
  for (let i = 0; i < 6; i++) await win.keyboard.press('ArrowLeft');
  await win.keyboard.press('Control+o');
  await expect.poll(() => lines(win)).toEqual(['function f() {', '    foo();', '    bar();', '}', 'function g() {}']);
  expect((await cmRanges(win.locator('.cm-content').first())).ranges).toEqual(['2:10']);
  await win.keyboard.press('ControlOrMeta+End');
  await win.keyboard.press('ArrowLeft');
  await win.keyboard.press('Control+o');
  await expect.poll(() => lines(win).then((l) => l.slice(4))).toEqual(['function g() {', '    ', '}']);
  expect((await cmRanges(win.locator('.cm-content').first())).ranges).toEqual(['5:14']);
});

test('mac ⌃T 多光标对调范围重叠:靠后的光标不改、被去掉,字符不重复(VSCode _getLoserCursorMap)', async () => {
  test.skip(process.platform !== 'darwin', '⌃T 只在 mac 绑定');
  test.setTimeout(90_000);
  const win = await launch();
  const content = win.locator('.cm-content').first();
  const cases: [doc: string, cols: [number, number], after: string[], cursor: string][] = [
    ['abcd\n', [2, 4], ['acbd', ''], '1:3'], // 此前 acbdc
    ['ab\n', [1, 2], ['ba', ''], '1:2'], // 此前 baba
    ['abcd', [1, 2], ['bacd'], '1:2'], // 此前 bacbd
  ];
  for (const [doc, [a, b], after, cursor] of cases) {
    await win.keyboard.press('Escape');
    await win.keyboard.press('ControlOrMeta+a');
    await win.keyboard.insertText(doc);
    await win.keyboard.press('ControlOrMeta+Home');
    for (let i = 0; i < a; i++) await win.keyboard.press('ArrowRight');
    const p = await charPoint(win, 0, b);
    await win.keyboard.down('Alt');
    await win.mouse.click(p.x, p.y);
    await win.keyboard.up('Alt');
    await expect.poll(() => cmRanges(content).then((r) => r.ranges), doc).toEqual([`1:${a}`, `1:${b}`]);
    await win.keyboard.press('Control+t');
    await expect.poll(() => lines(win), doc).toEqual(after);
    await expect.poll(() => cmRanges(content).then((r) => r.ranges), doc).toEqual([cursor]);
  }
});

test('Markdown 代码块里同样:⌘/ 多光标各自切换注释、mac ⌃T 行尾对调前两个字符', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui838-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui838-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'c.md'), '# T\n\n```js\n// a\nx\nb\n```\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await openTreeItem(win, /^c\.md$/);
  await editorModeButton(win, EDITOR_MODE_EDIT).click();
  const content = win.locator('main .milkdown .milkdown-code-block .cm-content');
  await expect(content).toContainText('// a', { timeout: 10_000 });
  const blockLines = () => content.locator('.cm-line').allTextContents();
  await content.locator('.cm-line').nth(0).click();
  await win.keyboard.press('Home');
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  await win.keyboard.press('ControlOrMeta+Alt+ArrowDown');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges.length)).toBe(3);
  await win.keyboard.press('ControlOrMeta+Slash');
  await expect.poll(blockLines).toEqual(['a', '// x', '// b']);
  if (process.platform !== 'darwin') return;
  await content.locator('.cm-line').nth(1).click();
  await win.keyboard.press('End');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['2:4']);
  await win.keyboard.press('Control+t');
  await expect.poll(blockLines).toEqual(['a', '//x ', '// b']);
});

test('Markdown 代码块里 ⌥↑ 多光标:不抛错、已在首行的光标原地保留、主光标不变(同代码编辑器 MoveLinesCommand)', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui1070-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui1070-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'c.md'), '# T\n\n```js\naaa\nbbb\nccc\n```\n\n```js\naaa\nbbb\nccc\n```\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(e.message));
  // CodeMirror 键表命令抛错经 logException 打到 console.error
  win.on('console', (m) => void (m.type() === 'error' && m.text().includes('TypeError') && errors.push(m.text())));
  await openTreeItem(win, /^c\.md$/);
  await editorModeButton(win, EDITOR_MODE_EDIT).click();
  const blocks = win.locator('main .milkdown .milkdown-code-block .cm-content');
  await expect(blocks).toHaveCount(2, { timeout: 10_000 });
  const blockLines = (i: number) => () => blocks.nth(i).locator('.cm-line').allTextContents();
  // a:主光标第 3 行行尾,⌥ 单击第 1 行行首加光标(此前抛 TypeError、内容不变、只剩一个光标)
  const a = blocks.nth(0);
  await a.locator('.cm-line').nth(2).click();
  await win.keyboard.press('End');
  await a.locator('.cm-line').nth(0).click({ modifiers: ['Alt'], position: { x: 1, y: 5 } });
  await expect.poll(() => cmRanges(a)).toEqual({ ranges: ['1:0', '3:3'], main: 1 });
  await win.keyboard.press('Alt+ArrowUp');
  await expect.poll(blockLines(0)).toEqual(['aaa', 'ccc', 'bbb']);
  await expect.poll(() => cmRanges(a)).toEqual({ ranges: ['1:0', '2:3'], main: 1 });
  // b:主光标第 1 行,⌥ 单击第 3 行(此前第 1 行光标丢失)
  const b = blocks.nth(1);
  await b.locator('.cm-line').nth(0).click();
  await win.keyboard.press('Home');
  await b.locator('.cm-line').nth(2).click({ modifiers: ['Alt'], position: { x: 1, y: 5 } });
  await expect.poll(() => cmRanges(b)).toEqual({ ranges: ['1:0', '3:0'], main: 0 });
  await win.keyboard.press('Alt+ArrowUp');
  await expect.poll(blockLines(1)).toEqual(['aaa', 'ccc', 'bbb']);
  await expect.poll(() => cmRanges(b)).toEqual({ ranges: ['1:0', '2:0'], main: 0 });
  await win.keyboard.type('X');
  await expect.poll(blockLines(1)).toEqual(['Xaaa', 'Xccc', 'bbb']);
  expect(errors).toEqual([]);
});

test('Markdown 代码块首行 ⌥↑ / 末行 ⌥↓:光标原地、焦点仍在代码块(不落到浏览器按段落移动)', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui1074-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui1074-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'c.md'), '# T\n\npara before\n\n```js\naaa\nbbb\n```\n\npara after\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await openTreeItem(win, /^c\.md$/);
  await editorModeButton(win, EDITOR_MODE_EDIT).click();
  const content = win.locator('main .milkdown .milkdown-code-block .cm-content');
  await expect(content).toContainText('aaa', { timeout: 10_000 });
  const blockLines = () => content.locator('.cm-line').allTextContents();
  const focusInBlock = () => content.evaluate((el) => el.contains(el.ownerDocument.activeElement));
  await content.locator('.cm-line').nth(0).click();
  await win.keyboard.press('End');
  await win.keyboard.press('ArrowLeft');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['1:2']);
  await win.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['1:2']);
  expect(await focusInBlock()).toBe(true);
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press('End');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['2:3']);
  await win.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['2:3']);
  expect(await focusInBlock()).toBe(true);
  await win.keyboard.type('X');
  await expect.poll(blockLines).toEqual(['aaa', 'bbbX']);
  await expect(win.locator('main .milkdown p', { hasText: 'para after' })).toHaveText('para after');
});

test('Markdown 代码块里 ⌘⌫ 选中 world:同代码编辑器删从行首到选区末尾得空行;⌘⌦ 删到行尾(VSCode deleteAllLeft / Right)', async () => {
  test.skip(process.platform !== 'darwin', '⌘⌫ / ⌘⌦ 只在 mac 绑定');
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui1072-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui1072-ws-'));
  dirs.push(ud, ws);
  writeFileSync(path.join(ws, 'c.md'), '# T\n\n```js\nhello world\nfoo bar\n```\n');
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  await openTreeItem(win, /^c\.md$/);
  await editorModeButton(win, EDITOR_MODE_EDIT).click();
  const content = win.locator('main .milkdown .milkdown-code-block .cm-content');
  await expect(content).toContainText('hello world', { timeout: 10_000 });
  const blockLines = () => content.locator('.cm-line').allTextContents();
  await content.locator('.cm-line').nth(0).click();
  await win.keyboard.press('End');
  await win.keyboard.press('Shift+Alt+ArrowLeft');
  await expect.poll(() => cmRanges(content).then((r) => r.ranges)).toEqual(['1:11->1:6']);
  await win.keyboard.press('Meta+Backspace');
  // 此前 CodeMirror 原版 deleteLineBoundaryBackward 只删选区 → `hello `
  await expect.poll(blockLines).toEqual(['', 'foo bar']);
  await content.locator('.cm-line').nth(1).click();
  await win.keyboard.press('Home');
  await win.keyboard.press('Alt+ArrowRight');
  await win.keyboard.press('Meta+Delete');
  await expect.poll(blockLines).toEqual(['', 'foo']);
});

/** 第 line 行(0 起)第 col 列字符左边界的屏幕坐标(col = 行长 → 行尾右侧)。 */
async function charPoint(win: Page, line: number, col: number): Promise<{ x: number; y: number }> {
  return win.evaluate(
    ([l, c]) => {
      const el = document.querySelectorAll('.cm-content')[0]!.querySelectorAll('.cm-line')[l]!;
      const len = el.textContent!.length;
      // 高亮把文字拆进多个 span:按累计长度找到第 i 个字符所在文本节点
      let i = Math.min(c, len - 1);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let text = walker.nextNode() as Text;
      while (i >= text.length) {
        i -= text.length;
        text = walker.nextNode() as Text;
      }
      const r = document.createRange();
      r.setStart(text, i);
      r.setEnd(text, i + 1);
      const rect = r.getBoundingClientRect();
      return { x: c >= len ? rect.right + 2 : rect.left + 1, y: rect.top + rect.height / 2 };
    },
    [line, col] as const,
  );
}

/** 先单击 from 放光标(⇧⌥ 列选择的起点是已有光标),再按住 ⇧⌥ 从 from 拖到 to。 */
async function columnDrag(win: Page, from: [number, number], to: [number, number]): Promise<void> {
  const a = await charPoint(win, ...from);
  const b = await charPoint(win, ...to);
  await win.mouse.click(a.x, a.y);
  await win.keyboard.down('Shift');
  await win.keyboard.down('Alt');
  await win.mouse.move(a.x, a.y);
  await win.mouse.down();
  await win.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await win.mouse.move(b.x, b.y, { steps: 4 });
  await win.mouse.up();
  await win.keyboard.up('Alt');
  await win.keyboard.up('Shift');
}

test('⇧⌥ 拖动列选择:跳过短行;从右下往左上拖 Esc 留起始行的选区(VSCode columnSelect)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('abcdef\nab\nabcdef');
  await expect.poll(() => lines(win)).toEqual(['abcdef', 'ab', 'abcdef']);
  await columnDrag(win, [0, 4], [2, 6]);
  await win.keyboard.type('Z');
  await expect.poll(() => lines(win)).toEqual(['abcdZ', 'ab', 'abcdZ']);
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('abcdef\nab\nabcdef');
  await columnDrag(win, [2, 6], [0, 4]);
  await win.keyboard.press('Escape'); // 只留主选区(再按一次会收拢成光标)
  await win.keyboard.type('Z');
  await expect.poll(() => lines(win)).toEqual(['abcdef', 'ab', 'abcdZ']);
});

test('⇧⌥ 单击 / 拖动的列选择从已有光标拉出,不是从按下处(VSCode ColumnSelect → getCursorColumnSelectData)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  const content = win.locator('.cm-content').first();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('abcdefgh\nabcdefgh\nabcdefgh\nabcdefgh\nabcdefgh');
  await expect.poll(() => lines(win)).toEqual(Array(5).fill('abcdefgh'));
  // 光标放在第 2 行第 2 列
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press('ArrowRight');
  await win.keyboard.press('ArrowRight');
  await expect.poll(() => cmRanges(content)).toEqual({ ranges: ['2:2'], main: 0 });
  // ⇧⌥ 单击第 5 行第 5 列 → 行 2–5、列 2→5,主选区在第 2 行
  const p = await charPoint(win, 4, 5);
  await win.keyboard.down('Shift');
  await win.keyboard.down('Alt');
  await win.mouse.click(p.x, p.y);
  await win.keyboard.up('Alt');
  await win.keyboard.up('Shift');
  const expected = { ranges: ['2:2->2:5', '3:2->3:5', '4:2->4:5', '5:2->5:5'], main: 0 };
  await expect.poll(() => cmRanges(content)).toEqual(expected);
  // 接着 ⇧⌥ 从第 4 行第 7 列拖到第 3 行第 5 列:仍从第 2 行第 2 列起算
  const a = await charPoint(win, 3, 7);
  const b = await charPoint(win, 2, 5);
  await win.keyboard.down('Shift');
  await win.keyboard.down('Alt');
  await win.mouse.move(a.x, a.y);
  await win.mouse.down();
  await win.mouse.move(b.x, b.y, { steps: 4 });
  await win.mouse.up();
  await win.keyboard.up('Alt');
  await win.keyboard.up('Shift');
  await expect.poll(() => cmRanges(content)).toEqual({ ranges: ['2:2->2:5', '3:2->3:5'], main: 0 });
});

test('⇧⌥ 拖动列选择:中文按每字 2 列算,中文行不被跳过(VSCode CursorColumns)', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('abcdefghij\n中文中文中文\nabcdefghij');
  await expect.poll(() => lines(win)).toEqual(['abcdefghij', '中文中文中文', 'abcdefghij']);
  await columnDrag(win, [0, 7], [2, 9]);
  await win.keyboard.type('Z');
  await expect.poll(() => lines(win)).toEqual(['abcdefgZj', '中文中Z中文', 'abcdefgZj']);
});

test('⇧⌥ 拖过已折叠区域:隐藏行不加选区,折叠不展开,选区落在鼠标所指行', async () => {
  test.setTimeout(90_000);
  const win = await launch();
  await win.keyboard.press('ControlOrMeta+a');
  await win.keyboard.insertText('f() {\n  aaaa\n  bbbb\n}\ncccccc');
  await win.keyboard.press('ControlOrMeta+Home');
  await win.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+BracketLeft' : 'Control+Shift+BracketLeft');
  await expect(win.locator('.cm-foldPlaceholder')).toHaveCount(1);
  // 花括号折叠到 `}` 之前:视图行为 'f() {…}'、'cccccc'(`}` 所在行行首被折叠隐藏,同样跳过)
  await expect.poll(async () => (await lines(win)).length).toBe(2);
  await columnDrag(win, [0, 1], [1, 3]);
  await win.keyboard.type('Z');
  await expect(win.locator('.cm-foldPlaceholder')).toHaveCount(1);
  await expect.poll(() => lines(win)).toEqual([expect.stringMatching(/^fZ \{.*\}$/), 'cZccc']);
});
