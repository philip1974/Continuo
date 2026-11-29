// 括号对着色(editor.bracketPairColorization.enabled,默认开):真实渲染的括号按层级取 --md-bracket-1..3,字符串 / 注释里的括号保持
// 正文色,多出来的右括号用 --md-bracket-unexpected;关掉设置即恢复。大文件(10 万行 / 2 MB 单行)开 / 关耗时相近(只算可视范围)。
// BDD: src/__tests__/editor-bracket-colorization/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';
import { compareSettingCost } from './helpers/editor-perf';

const JS = 'function f(a) {\n  return g((a[0]), "(", [{ x: 1 }]); // )\n}\n)\n';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui234-bpc-ws-'));
    writeFileSync(path.join(root, 'brackets.js'), JS);
    writeFileSync(path.join(root, 'tpl.ts'), 'f(`${g(1)}`);\n');
    // 10 万行(≈ 4.6 MB,括号密集)与 2 MB 单行 minified(14 万个元素的数组)
    const block = 'function f(a) {\n  if ((a[0] + g(a)) > 1) { return [{ x: (1) }]; }\n  return h(`${a}`);\n}\n';
    writeFileSync(path.join(root, 'big.ts'), block.repeat(25_000));
    writeFileSync(path.join(root, 'min.js'), `var a=${'[1,{"k":"v"},2],'.repeat(140_000)}0;\n`);
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const tokenColor = (window: Page, name: string) =>
  window.evaluate((n) => {
    const probe = document.createElement('div');
    probe.style.color = `var(${n})`;
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, name);

/** 第 2 行里每个括号字符的实际渲染颜色(按出现顺序)。 */
function bracketColorsOfLine(window: Page, n: number): Promise<{ ch: string; color: string }[]> {
  return window.locator('.cm-content').first().evaluate((content, line) => {
    const el = content.querySelectorAll<HTMLElement>('.cm-line')[line - 1]!;
    const out: { ch: string; color: string }[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      for (const ch of t.textContent ?? '') {
        if ('()[]{}'.includes(ch)) out.push({ ch, color: getComputedStyle(t.parentElement!).color });
      }
    }
    return out;
  }, n);
}

test('括号按层级三色、字符串 / 注释里的不着色、多出的右括号用错误色;关掉设置即恢复正文色', async ({ window }) => {
  await openWorkspaceFile(window, ['brackets.js']);
  await expect(window.locator('.cm-content').first()).toContainText('return g');
  const [c1, c2, c3, bad] = await Promise.all(
    ['--md-bracket-1', '--md-bracket-2', '--md-bracket-3', '--md-bracket-unexpected'].map((n) => tokenColor(window, n)),
  );
  expect(new Set([c1, c2, c3, bad]).size).toBe(4);
  /** 不是任何括号色(字符串 / 注释里的括号保持语法色) */
  const plain = { asymmetricMatch: (c: unknown) => ![c1, c2, c3, bad].includes(c as string) };

  // 第 2 行:g( ( a[ ] ) , "(" , [ { } ] ) // )
  await expect.poll(() => bracketColorsOfLine(window, 2)).toEqual([
    { ch: '(', color: c2 },
    { ch: '(', color: c3 },
    { ch: '[', color: c1 },
    { ch: ']', color: c1 },
    { ch: ')', color: c3 },
    { ch: '(', color: plain },
    { ch: '[', color: c3 },
    { ch: '{', color: c1 },
    { ch: '}', color: c1 },
    { ch: ']', color: c3 },
    { ch: ')', color: c2 },
    { ch: ')', color: plain },
  ]);
  // 第 4 行多出来的右括号
  expect(await bracketColorsOfLine(window, 4)).toEqual([{ ch: ')', color: bad }]);

  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.bracketPairColorization.enabled', false));
  await expect(window.locator('.cm-content [class*="cm-bracket-"]')).toHaveCount(0);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.bracketPairColorization.enabled', true));
  await expect(window.locator('.cm-content .cm-bracket-unexpected')).toHaveCount(1);
});

test('模板字符串插值:`${` 整个与 `}` 同色(VSCode TS brackets 含 ["${", "}"]),插值里的括号层级加一', async ({ window }) => {
  await openWorkspaceFile(window, ['tpl.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('g(1)');
  const [c1, c2, c3] = await Promise.all(['--md-bracket-1', '--md-bracket-2', '--md-bracket-3'].map((n) => tokenColor(window, n)));
  const marks = () =>
    window
      .locator('.cm-content [class*="cm-bracket-"]')
      .evaluateAll((els) => els.map((el) => ({ text: el.textContent, color: getComputedStyle(el).color })));
  await expect.poll(marks).toEqual([
    { text: '(', color: c1 },
    { text: '${', color: c2 },
    { text: '(', color: c3 },
    { text: ')', color: c3 },
    { text: '}', color: c2 },
    { text: ')', color: c1 },
  ]);
});

test('大文件:10 万行与 2 MB 单行 minified,括号着色开 / 关耗时相近', async ({ window }) => {
  test.setTimeout(180_000);
  await compareSettingCost(window, 'big.ts', false, 'editor.bracketPairColorization.enabled', true, false);
  await compareSettingCost(window, 'min.js', true, 'editor.bracketPairColorization.enabled', true, false);
});
