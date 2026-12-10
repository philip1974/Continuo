// 真实按键:退格只成对删自动补上的括号、Markdown 源码模式选中输入 * 包裹且 " 不自动闭合、多光标部分有选区时左括号按普通输入、
// 光标后是逗号时左括号也闭合、⇧⌫ / mac ⌃H / ⌃⌫ 同 ⌫ 成对删、Markdown 编辑模式代码块同 .js
//(VSCode autoClosingDelete / autoSurround / autoCloseBefore;第一百一十八轮审计 B 组)。打包产物经构建期补丁
// scripts/vite-codemirror-close-brackets.ts。BDD: src/__tests__/editor-auto-closing/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const cmContent = (window: Page): Locator => window.locator('main .cm-content');

type Sel = { create(ranges: unknown[], main?: number): unknown; range(anchor: number, head: number): unknown };
type CmView = {
  state: { doc: { toString(): string }; selection: { constructor: Sel } };
  dispatch(spec: unknown): void;
  focus(): void;
};
type CmEl = { cmTile: { root: { view: CmView } } };

/** 写文件、打开、把选区设成 [anchor, head](页面里拿不到模块导入,用选区实例的构造器)。 */
async function openAt(window: Page, root: string, name: string, doc: string, anchor: number, head = anchor): Promise<void> {
  writeFileSync(path.join(root, name), doc);
  await openWorkspaceFile(window, [name]);
  await expect(cmContent(window)).toBeVisible({ timeout: 10_000 });
  await expect(cmContent(window)).toContainText(doc.split('\n')[0]!.slice(0, 3));
  await cmContent(window).evaluate(
    (el, [a, h]) => {
      const view = (el as unknown as CmEl).cmTile.root.view;
      view.focus();
      const S = view.state.selection.constructor;
      view.dispatch({ selection: S.create([S.range(a!, h!)]) });
    },
    [anchor, head],
  );
}

const docText = (window: Page): Promise<string> =>
  cmContent(window).evaluate((el) => (el as unknown as CmEl).cmTile.root.view.state.doc.toString());

test('退格:文件里本来就有的 foo() 只删左括号;刚自动补上的成对删', async ({ window, workspaceRoot }) => {
  await openAt(window, workspaceRoot, 'a.js', 'foo()\nbar', 4);
  await window.keyboard.press('Backspace');
  await expect.poll(() => docText(window)).toBe('foo)\nbar');
  await window.keyboard.press('End');
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('End');
  await window.keyboard.type('(');
  await expect.poll(() => docText(window)).toBe('foo)\nbar()');
  await window.keyboard.press('Backspace');
  await expect.poll(() => docText(window)).toBe('foo)\nbar');
});

// 第 333 轮审计 B 组:VSCode deleteLeft 的 secondary 键(⇧⌫,mac 另有 ⌃H / ⌃⌫)同 ⌫ 成对删(此前都得 `foo)`)
test('⇧⌫ / mac ⌃H / ⌃⌫:刚自动补上的括号成对删(同 ⌫)', async ({ window, workspaceRoot }) => {
  await openAt(window, workspaceRoot, 'c.js', 'foo\n', 3);
  const keys = process.platform === 'darwin' ? ['Shift+Backspace', 'Control+h', 'Control+Backspace'] : ['Shift+Backspace'];
  for (const key of keys) {
    await window.keyboard.type('(');
    await expect.poll(() => docText(window)).toBe('foo()\n');
    await window.keyboard.press(key);
    await expect.poll(() => docText(window), key).toBe('foo\n');
  }
});

test('Markdown 源码模式:选中输入 * 包裹;" 不自动闭合', async ({ window, workspaceRoot }) => {
  await openAt(window, workspaceRoot, 'a.md', 'make bold now\n', 5, 9);
  await window.keyboard.type('*');
  await expect.poll(() => docText(window)).toBe('make *bold* now\n');
  await window.keyboard.press('End');
  await window.keyboard.type(' "hi');
  await expect.poll(() => docText(window)).toBe('make *bold* now "hi\n');
});

test('多光标一处有选区、一处为空:输入 ( 既不包裹也不闭合', async ({ window, workspaceRoot }) => {
  await openAt(window, workspaceRoot, 'q.js', 'abc x\n', 0, 3);
  await cmContent(window).evaluate((el) => {
    const view = (el as unknown as CmEl).cmTile.root.view;
    const S = view.state.selection.constructor;
    view.dispatch({ selection: S.create([S.range(0, 3), S.range(5, 5)], 1) });
  });
  await window.keyboard.type('(');
  await expect.poll(() => docText(window)).toBe('( x(\n');
});

// 第 334 轮审计 B 组:Markdown 编辑模式代码块此前是 Crepe 原生 closeBrackets(`x(.y`、`<` 替换选区、包裹后的 `)` 被越过)
test('Markdown 编辑模式 js 代码块:光标后是 . 补右括号、选中键入 < 包裹、包裹后键入 ) 不越过(同 .js)', async ({
  window,
  workspaceRoot,
}) => {
  /** 在 content 所在编辑器里跑三条复现,返回各步之后的文档。 */
  const scenario = async (content: Locator): Promise<string[]> => {
    const text = (): Promise<string> => content.evaluate((el) => (el as unknown as CmEl).cmTile.root.view.state.doc.toString());
    const select = (a: number, h: number): Promise<void> =>
      content.evaluate(
        (el, [x, y]) => {
          const view = (el as unknown as CmEl).cmTile.root.view;
          view.focus();
          const S = view.state.selection.constructor;
          view.dispatch({ selection: S.create([S.range(x!, y!)]) });
        },
        [a, h],
      );
    const out: string[] = [];
    await select(1, 1);
    await window.keyboard.type('(');
    out.push(await text());
    await select(6, 9);
    await window.keyboard.type('<');
    out.push(await text());
    await select(7, 10);
    await window.keyboard.type('(');
    await window.keyboard.press('ArrowRight');
    await window.keyboard.type(')');
    out.push(await text());
    return out;
  };
  const want = ['x().y\nabc', 'x().y\n<abc>', 'x().y\n<(abc))>'];

  await openAt(window, workspaceRoot, 'a.js', 'x.y\nabc', 0);
  await expect.poll(() => cmContent(window).locator('.cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
  expect(await scenario(cmContent(window))).toEqual(want);

  writeFileSync(path.join(workspaceRoot, 'm.md'), '```js\nx.y\nabc\n```\n');
  await openWorkspaceFile(window, ['m.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const block = window.locator('main .milkdown .milkdown-code-block .cm-content');
  await expect(block).toContainText('x.y', { timeout: 10_000 });
  await expect.poll(() => block.locator('.cm-line span[class]').count(), { timeout: 10_000 }).toBeGreaterThan(0);
  expect(await scenario(block)).toEqual(want);
});

test('光标后是逗号:输入 ( 也补右括号', async ({ window, workspaceRoot }) => {
  await openAt(window, workspaceRoot, 'b.js', 'f(, b)\n', 2);
  await window.keyboard.type('(');
  await expect.poll(() => docText(window)).toBe('f((), b)\n');
});
