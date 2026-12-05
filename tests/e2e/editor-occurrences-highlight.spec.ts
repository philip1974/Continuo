// 光标处单词的其它出现处(editor.occurrencesHighlight,默认 singleFile):真实单击词内(无选区)→ 同一个词的每个出现处有高亮底色,
// 大小写不同 / 只是前缀的词不算;设置 off 后不再高亮;大文件开 / 关耗时相近。BDD: src/__tests__/editor-occurrences-highlight/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';
import { compareSettingCost } from './helpers/editor-perf';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui157-oh-ws-'));
    writeFileSync(path.join(root, 'w.ts'), 'const total = 1;\nconsole.log(total + total);\nconst totals = Total;\n');
    writeFileSync(path.join(root, 'f.txt'), 'foo bar foobar xfoobar foo\n');
    const block = 'function f() {\n    if (total) {\n        return total + 1;\n    }\n';
    writeFileSync(path.join(root, 'big.ts'), block.repeat(25_000));
    writeFileSync(path.join(root, 'min.js'), `var a=${'[total,{"k":"v"},2],'.repeat(100_000)}0;\n`);
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const marks = (window: Page, content = window.locator('.cm-content').first()) =>
  content.evaluate((content) =>
    [...content.querySelectorAll('.cm-selectionMatch')].map((el) => ({
      text: el.textContent,
      bg: getComputedStyle(el).backgroundColor,
    })),
  );

test('单击词内 → 该词每个出现处有高亮底色(区分大小写、全词);设置 off → 不再高亮', async ({ window }) => {
  await openWorkspaceFile(window, ['w.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('console.log');
  await window.locator('.cm-line').first().getByText('total').click();
  await expect.poll(async () => (await marks(window)).map((m) => m.text)).toEqual(['total', 'total', 'total']);
  for (const m of await marks(window)) expect(m.bg).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);

  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.occurrencesHighlight', 'off'));
  await window.locator('.cm-line').nth(1).getByText('console').click();
  await window.locator('.cm-line').first().getByText('total').click();
  await window.waitForTimeout(200);
  expect(await marks(window)).toEqual([]);
});

test('改设置即时生效,不必先移光标:off → 已有高亮立即消失;singleFile → 立即出现', async ({ window }) => {
  await openWorkspaceFile(window, ['w.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('console.log');
  await window.locator('.cm-line').first().getByText('total').click();
  await expect.poll(async () => (await marks(window)).length).toBe(3);
  await waitForTestHooks(window);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.occurrencesHighlight', 'off'));
  await expect.poll(() => marks(window)).toEqual([]);
  await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.occurrencesHighlight', 'singleFile'));
  await expect.poll(async () => (await marks(window)).length).toBe(3);
});

// 第 310 轮 B2:VSCode wordHighlighter 失焦且焦点不在任何代码编辑器 → 清除,正文重新获焦 → 重算;选区相同文本高亮失焦保留。
test('焦点到资源管理器 → 光标处单词高亮消失,点回编辑器重现;选区相同文本高亮失焦保留', async ({ window }) => {
  await openWorkspaceFile(window, ['w.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('console.log');
  await window.locator('.cm-line').first().getByText('total').click();
  await expect.poll(async () => (await marks(window)).length).toBe(3);

  const treeItem = window.getByRole('treeitem', { name: /f\.txt/ });
  await treeItem.focus();
  await expect(treeItem).toBeFocused();
  await expect.poll(() => marks(window)).toEqual([]);

  await window.locator('.cm-line').first().getByText('total').click();
  await expect.poll(async () => (await marks(window)).length).toBe(3);

  // 双击选中 total:选区高亮不限整词(totals 里的 total 也算),不含选区本身
  await window.locator('.cm-line').first().getByText('total').dblclick();
  await expect.poll(async () => (await marks(window)).map((m) => m.text)).toEqual(['total', 'total', 'total']);
  await treeItem.focus();
  await expect(treeItem).toBeFocused();
  await window.waitForTimeout(200);
  expect((await marks(window)).map((m) => m.text)).toEqual(['total', 'total', 'total']);
});

// 第 312 轮 A1:新开的编辑器按当时焦点初始化 —— 资源管理器单击预览、焦点留在树 → 光标(文首 const)处单词不高亮;点进编辑器后出现
test('资源管理器单击预览打开、焦点在树 → 无单词高亮;点进编辑器后出现', async ({ window }) => {
  const treeItem = window.getByRole('treeitem', { name: /w\.ts/ });
  await expect(treeItem).toBeVisible({ timeout: 10_000 });
  await treeItem.click();
  await expect(window.locator('.cm-content').first()).toContainText('console.log', { timeout: 10_000 });
  await expect(treeItem).toBeFocused();
  await window.waitForTimeout(300);
  expect(await marks(window)).toEqual([]);

  await window.locator('.cm-line').first().getByText('total').click();
  await expect.poll(async () => (await marks(window)).map((m) => m.text)).toEqual(['total', 'total', 'total']);
});

// 第 311 轮 A1:单词高亮只在拥有焦点的编辑器部件(含其查找框)里显示 —— 焦点经查找框 / 另一个编辑器再到编辑器外时同样清除
test('焦点经查找框再到资源管理器 → 光标处单词高亮消失', async ({ window }) => {
  await openWorkspaceFile(window, ['w.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('console.log');
  await window.locator('.cm-line').first().getByText('total').click();
  await expect.poll(async () => (await marks(window)).length).toBe(3);
  await window.keyboard.press('ControlOrMeta+KeyF');
  await expect(window.locator('.cm-search [name="search"]')).toBeFocused();
  await window.waitForTimeout(200);
  expect(await marks(window)).toHaveLength(3);

  const treeItem = window.getByRole('treeitem', { name: /f\.txt/ });
  await treeItem.focus();
  await expect(treeItem).toBeFocused();
  await expect.poll(() => marks(window)).toEqual([]);
});

test('⌘\\ 拆分后点进右侧编辑器 → 左侧光标处单词高亮消失;再到资源管理器仍无;点回左侧重现', async ({ window }) => {
  await openWorkspaceFile(window, ['w.ts']);
  const left = window.locator('[data-editor-panel-root]').nth(0).locator('.cm-content');
  await expect(left).toContainText('console.log');
  await left.locator('.cm-line').first().getByText('total').click();
  await expect.poll(async () => (await marks(window, left)).length).toBe(3);
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(window.locator('[data-editor-panel-root]')).toHaveCount(2);
  const right = window.locator('[data-editor-panel-root]').nth(1).locator('.cm-content');
  await expect(right).toContainText('console.log');
  await right.locator('.cm-line').nth(1).getByText('console').click();
  await expect.poll(() => marks(window, left)).toEqual([]);

  const treeItem = window.getByRole('treeitem', { name: /f\.txt/ });
  await treeItem.focus();
  await expect(treeItem).toBeFocused();
  await window.waitForTimeout(200);
  expect(await marks(window, left)).toEqual([]);
  expect(await marks(window, right)).toEqual([]);

  await left.locator('.cm-line').first().getByText('total').click();
  await expect.poll(async () => (await marks(window, left)).length).toBe(3);
});

// 第 137 轮 A1:VSCode SelectionHighlighter 只在查找词与选区相同时不画选区高亮;查找词不同时查找匹配里的选区高亮照样看得见
for (const hc of [false, true]) {
  test(`⌘F 打开时:查找词 ≠ 选区 → 查找匹配里的选区高亮看得见;查找词 = 选区 → 不画选区高亮${hc ? '(高对比深色)' : ''}`, async ({
    window,
  }) => {
    if (hc) {
      await waitForTestHooks(window);
      await window.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.theme', 'hcDark'));
      await expect.poll(() => window.evaluate(() => document.documentElement.classList.contains('hc-black'))).toBe(true);
    }
    await openWorkspaceFile(window, ['f.txt']);
    const content = window.locator('.cm-content').first();
    await expect(content).toContainText('xfoobar');
    await content.click();
    await window.keyboard.press('ControlOrMeta+KeyF');
    const search = window.locator('.cm-search [name="search"]');
    await expect(search).toBeFocused();
    await search.selectText();
    await window.keyboard.type('foobar');
    await expect.poll(() => window.locator('.cm-searchMatch').count()).toBeGreaterThan(0);
    // 回编辑器选中开头的 foo(面板仍开着)
    await window.locator('.cm-line').first().click();
    await window.keyboard.press('ControlOrMeta+ArrowUp');
    for (let i = 0; i < 3; i++) await window.keyboard.press('Shift+ArrowRight');
    await expect(window.locator('.cm-search')).toBeVisible();
    const seen = () =>
      content.evaluate((el) =>
        [...el.querySelectorAll('.cm-selectionMatch')].map((m) => {
          const s = getComputedStyle(m);
          return { text: m.textContent, bg: s.backgroundColor, outline: s.outlineStyle };
        }),
      );
    await expect.poll(async () => (await seen()).map((m) => m.text)).toEqual(['foo', 'foo', 'foo']);
    for (const m of await seen()) {
      if (hc) expect(m.outline).toBe('dotted');
      else expect(m.bg).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
    }
    // 查找词改成与选区相同 → 只剩查找高亮
    await search.selectText();
    await window.keyboard.type('foo');
    await expect.poll(() => window.locator('.cm-searchMatch').count()).toBeGreaterThan(0);
    await window.locator('.cm-line').first().click();
    await window.keyboard.press('ControlOrMeta+ArrowUp');
    for (let i = 0; i < 3; i++) await window.keyboard.press('Shift+ArrowRight');
    await window.waitForTimeout(200);
    expect(await seen()).toEqual([]);
  });
}

test('大文件:10 万行与 2 MB 单行 minified,单词高亮开 / 关耗时相近', async ({ window }) => {
  test.setTimeout(180_000);
  await compareSettingCost(window, 'big.ts', false, 'editor.occurrencesHighlight', 'singleFile', 'off');
  await compareSettingCost(window, 'min.js', true, 'editor.occurrencesHighlight', 'singleFile', 'off');
});
