// 在文件中查找 · 重度用户场景(第八十四轮审计 B,src/__tests__/workspace-search):正则 `^` / `$` 按行、`\p{…}`、被跟踪的 build/ 可搜
//(node_modules 仍排除)、> 1 MiB 的大文件可搜、编辑已打开文件后结果更新且点击跳对、↑ / ↓ 历史、折叠 / 清除 / 刷新。走真实 main worker。
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';

const QUERY = /^(搜索|Search|검색)$/;
const STATUS = '[data-testid=search-panel] [data-search-status]';
const summary = (files: number, results: number) =>
  new RegExp(`(${files} 个文件中有 ${results} 个结果|${results} results? in ${files} files?|파일 ${files}개에서 결과 ${results}개)`);
const resultsTree = (window: Page) => window.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ });
const panelButton = (window: Page, name: RegExp) => window.locator('[data-testid=search-panel]').getByRole('button', { name });
const REGEX = /^(使用正则表达式|Use Regular Expression|정규식 사용)/;

async function openSearch(window: Page) {
  await waitForTestHooks(window);
  await window.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  return input;
}

const caretLine = (window: Page) =>
  window.evaluate(() => {
    const sel = document.getSelection();
    const line = sel?.anchorNode?.parentElement?.closest('.cm-line');
    return line ? `${line.textContent}|${document.getSelection()?.toString()}` : null;
  });

test('正则 ^ / $ 按行命中、\\p{Script=Han}+ 可用', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'anchors.ts'), 'import x from "x";\nconst a = 1;\n  const b = 2\nlet c = 3;\nconst d = "汉字";\n');
  const input = await openSearch(window);
  await panelButton(window, REGEX).click();
  await input.fill('^const');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
  await input.fill(';$');
  // anchors.ts 4 行 + 预置的 src/a.ts、src/b.ts 各 1 行
  await expect(window.locator(STATUS)).toHaveText(summary(3, 6), { timeout: 10_000 });
  await input.fill('\\p{Script=Han}+');
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  await expect(resultsTree(window).locator('mark').first()).toHaveText('汉字');
});

test('被跟踪的 build/ 可搜到,node_modules 仍排除;超过 1 MiB 的文件可搜', async ({ window, workspaceRoot }) => {
  mkdirSync(path.join(workspaceRoot, 'build'), { recursive: true });
  mkdirSync(path.join(workspaceRoot, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(path.join(workspaceRoot, 'build', 'tool.ts'), 'export const zebraword = 1;\n');
  writeFileSync(path.join(workspaceRoot, 'node_modules', 'pkg', 'index.js'), 'zebraword\n');
  writeFileSync(path.join(workspaceRoot, 'big.log'), `${'filler line of text\n'.repeat(120_000)}zebraword at the end\n`); // ≈ 2.4 MB
  const input = await openSearch(window);
  await input.fill('zebraword');
  await expect(window.locator(STATUS)).toHaveText(summary(2, 2), { timeout: 15_000 });
  const files = resultsTree(window).locator('[aria-level="1"]');
  await expect(files).toHaveCount(2);
  await expect(files.filter({ hasText: 'tool.ts' })).toHaveCount(1);
  await expect(files.filter({ hasText: 'big.log' })).toHaveCount(1);
  await expect(resultsTree(window)).not.toContainText('index.js');
});

test('编辑已打开的结果文件后结果更新,点击跳到新位置', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'live.ts'), 'one\nlet liveneedle = 1;\n');
  const input = await openSearch(window);
  await input.fill('liveneedle');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  const tree = resultsTree(window);
  // 双击:常驻打开并聚焦编辑器(单击焦点留在结果树)
  await tree.getByRole('treeitem').nth(1).dblclick();
  await expect.poll(() => caretLine(window), { timeout: 10_000 }).toBe('let liveneedle = 1;|liveneedle');
  // 在文件开头插入两行 + 再加一个匹配:结果防抖后按新内容重算
  await window.keyboard.press('ControlOrMeta+Home');
  // 第二行用没有补全候选的内容:「line」是「liveneedle」的子序列,负载高时补全弹层先打开,回车会接受补全多出一个匹配
  await window.keyboard.type('liveneedle top\n0\n');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
  await expect(tree.getByRole('treeitem').nth(2)).toContainText('let liveneedle = 1;');
  await tree.getByRole('treeitem').nth(2).dblclick();
  await expect.poll(() => caretLine(window), { timeout: 10_000 }).toBe('let liveneedle = 1;|liveneedle');
  const lineNo = await window.evaluate(() => {
    const line = document.getSelection()?.anchorNode?.parentElement?.closest('.cm-line');
    return line ? [...line.parentElement!.children].indexOf(line) + 1 : -1;
  });
  expect(lineNo).toBe(4);
});

test('查询框 ↑ / ↓ 翻历史;⌘↓ 进结果树;全部折叠 ↔ 展开、刷新、清除', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'h.ts'), 'alpha\nbeta\n');
  const input = await openSearch(window);
  await input.fill('alpha');
  await input.press('Enter');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  await input.fill('beta');
  await input.press('Enter');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  await input.fill('');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('beta');
  await input.press('ArrowUp');
  await expect(input).toHaveValue('alpha');
  await input.press('ArrowDown');
  await expect(input).toHaveValue('beta');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });

  await input.press('ControlOrMeta+ArrowDown');
  const tree = resultsTree(window);
  await expect(tree).toBeFocused();

  const fileRow = tree.locator('[aria-level="1"]').first();
  await panelButton(window, /^(全部折叠|Collapse All|모두 축소)$/).click();
  await expect(fileRow).toHaveAttribute('aria-expanded', 'false');
  await expect(tree.getByRole('treeitem')).toHaveCount(1);
  await panelButton(window, /^(全部展开|Expand All|모두 펼치기)$/).click();
  await expect(fileRow).toHaveAttribute('aria-expanded', 'true');

  // 刷新:磁盘内容变了,重搜后计数更新
  writeFileSync(path.join(workspaceRoot, 'src', 'h.ts'), 'beta\nbeta\n');
  await panelButton(window, /^(刷新|Refresh|새로 고침)$/).click();
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
  await expect(input).toBeFocused();

  await panelButton(window, /^(清除搜索结果|Clear Search Results|검색 결과 지우기)$/).click();
  await expect(input).toHaveValue('');
  await expect(tree.getByRole('treeitem')).toHaveCount(0);
  await expect(input).toBeFocused();
});
