// 真实按键:退格只成对删自动补上的括号、Markdown 源码模式选中输入 * 包裹且 " 不自动闭合、多光标部分有选区时左括号按普通输入、
// 光标后是逗号时左括号也闭合、⇧⌫ / mac ⌃H / ⌃⌫ 同 ⌫ 成对删
//(VSCode autoClosingDelete / autoSurround / autoCloseBefore;第一百一十八轮审计 B 组)。打包产物经构建期补丁
// scripts/vite-codemirror-close-brackets.ts。BDD: src/__tests__/editor-auto-closing/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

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

test('光标后是逗号:输入 ( 也补右括号', async ({ window, workspaceRoot }) => {
  await openAt(window, workspaceRoot, 'b.js', 'f(, b)\n', 2);
  await window.keyboard.type('(');
  await expect.poll(() => docText(window)).toBe('f((), b)\n');
});
