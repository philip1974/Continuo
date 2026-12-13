// 在文件中查找(⇧⌘F,src/__tests__/workspace-search):搜索出结果、点击跳转行列、正则 / 大小写、非法正则提示、
// 包含 / 排除、新查询取代旧查询、编辑器选区带入。走真实 main 搜索 worker。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const QUERY = /^(搜索|Search|검색)$/;
const STATUS = '[data-testid=search-panel] [data-search-status]';
const summary = (files: number, results: number) =>
  new RegExp(`(${files} 个文件中有 ${results} 个结果|${results} results? in ${files} files?|파일 ${files}개에서 결과 ${results}개)`);
const NO_RESULTS = /(未找到结果|No results found|결과 없음)/;
const resultsTree = (window: Page) => window.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ });

async function openSearch(window: Page) {
  await waitForTestHooks(window);
  await window.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  return input;
}

const toggle = (window: Page, name: RegExp) =>
  window.locator('[data-testid=search-panel]').getByRole('button', { name });

/** 编辑器光标所在行文本与列偏移(0 起)。 */
const caret = (window: Page) =>
  window.evaluate(() => {
    const sel = document.getSelection();
    const line = sel?.anchorNode?.parentElement?.closest('.cm-line') ?? (sel?.anchorNode as Element | null)?.closest?.('.cm-line');
    if (!sel?.anchorNode || !line) return null;
    const r = document.createRange();
    r.setStart(line, 0);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    return `${line.textContent}|${r.toString().length}`;
  });

test('⇧⌘F 搜索出结果(按文件分组 + 计数),点击匹配行打开并定位行列', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'c.ts'), 'line1\n    const needle = 3;\nneedle();\n');
  const input = await openSearch(window);
  await input.fill('needle');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
  const tree = resultsTree(window);
  await expect(tree.getByRole('treeitem')).toHaveCount(3);
  await expect(tree.getByRole('treeitem').first()).toContainText('c.ts');
  await expect(tree.locator('mark').first()).toHaveText('needle');

  // 单击(VSCode ResourceNavigator.onPointer preserveFocus):以预览方式打开并选中匹配,焦点留在结果树
  await tree.getByRole('treeitem').nth(1).click();
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/c\.ts$/);
  await expect(window.locator('main .cm-selectionBackground').first()).toBeVisible({ timeout: 10_000 });
  await window.waitForTimeout(300);
  await expect(tree).toBeFocused();
  // Space(list.toggleExpand → 保留焦点)同样:换到下一个匹配,焦点仍在结果树
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('Space');
  await expect.poll(() => window.locator('main .cm-selectionBackground').count(), { timeout: 10_000 }).toBeGreaterThan(0);
  await window.waitForTimeout(300);
  await expect(tree).toBeFocused();
  // Enter(list.select):常驻打开,焦点进编辑器并选中匹配范围(VSCode 同,不只放光标)
  await window.keyboard.press('ArrowUp');
  await window.keyboard.press('Enter');
  await expect.poll(() => caret(window), { timeout: 10_000 }).toBe('    const needle = 3;|10');
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('needle');
});

test('双击匹配行:常驻打开并聚焦编辑器', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'c.ts'), 'line1\n    const needle = 3;\n');
  const input = await openSearch(window);
  await input.fill('needle');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  await resultsTree(window).getByRole('treeitem').nth(1).dblclick();
  await expect.poll(() => caret(window), { timeout: 10_000 }).toBe('    const needle = 3;|10');
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('needle');
});

// VSCode search.sortOrder: default(comparePaths):同一目录的结果相邻、同目录文件先于子目录,与搜索编辑器一致
test('结果按路径逐级排序,同一目录的结果不被同名文件打散', async ({ window, workspaceRoot }) => {
  for (const rel of ['p/x.md', 'q/x.md', 'p/y.md', 'p/sub/x.md', 'top.md']) {
    mkdirSync(path.dirname(path.join(workspaceRoot, rel)), { recursive: true });
    writeFileSync(path.join(workspaceRoot, rel), 'sortneedle\n');
  }
  const input = await openSearch(window);
  await input.fill('sortneedle');
  await expect(window.locator(STATUS)).toHaveText(summary(5, 5), { timeout: 10_000 });
  const fileRows = resultsTree(window).locator('[role=treeitem][aria-level="1"]');
  expect(await fileRows.evaluateAll((els) => els.map((e) => e.getAttribute('title')))).toEqual([
    'top.md',
    'p/x.md',
    'p/y.md',
    'p/sub/x.md',
    'q/x.md',
  ]);
});

// VSCode SearchView.updateTextFromSelection:正则模式下带入的选区按字面转义
test('正则模式下编辑器选区带入查询框时按字面转义', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'rx.ts'), 'call(a.b)'); // 单行:全选即单行选区
  const input = await openSearch(window);
  await toggle(window, /^(使用正则表达式|Use Regular Expression|정규식 사용)$/).click();
  await openWorkspaceFile(window, ['rx.ts']);
  const line = window.locator('main .cm-content .cm-line').first();
  await expect(line).toHaveText('call(a.b)', { timeout: 10_000 });
  await line.click();
  await window.keyboard.press('ControlOrMeta+A');
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(input).toHaveValue('call\\(a\\.b\\)');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
});

// VSCode SearchView.updateTextFromFindWidget(第 150 轮):焦点在编辑器查找框时不带入边输入边跳转留下的编辑器选区;查找框里
// 只有光标 → 不带入;有选中文字 → 带入查找词(不转义)并同步区分大小写 / 全字匹配 / 正则
test('焦点在代码编辑器查找框:只有光标不带入;全选后带入查找词与正则选项,不带入编辑器里的匹配文字', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'fw.ts'), 'const QZXBAR = 1;\nconst x = qzxBAR;\n');
  await openWorkspaceFile(window, ['fw.ts']);
  const line = window.locator('main .cm-content .cm-line').nth(2);
  await expect(window.locator('main .cm-content .cm-line').first()).toHaveText('const QZXBAR = 1;', { timeout: 10_000 });
  await line.click(); // 末尾空行:⌘F 不带入单词
  await window.keyboard.press('ControlOrMeta+KeyF');
  const find = window.locator('main .cm-search [name="search"]');
  await expect(find).toBeFocused();
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+KeyR' : 'Alt+KeyR');
  await window.keyboard.type('qzx.a');
  await expect.poll(() => window.evaluate(() => document.querySelector('main .cm-selectionBackground') !== null)).toBe(true);
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(input).toHaveValue('');
  const regex = toggle(window, /^(使用正则表达式|Use Regular Expression|정규식 사용)$/);
  await expect(regex).toHaveAttribute('aria-pressed', 'false');

  await find.click();
  await window.keyboard.press('ControlOrMeta+A');
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(input).toHaveValue('qzx.a');
  await expect(regex).toHaveAttribute('aria-pressed', 'true');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
});

test('焦点在 Markdown 查找条的查找框:全选后 ⇧⌘F 带入查找词(不带入编辑器里的匹配文字)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'fw.md'), '# Doc\n\nThe MDNEEDLE word and mdneedle again.\n');
  await openWorkspaceFile(window, ['fw.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm.locator('h1')).toHaveText('Doc', { timeout: 10_000 });
  await pm.locator('h1').click();
  await window.keyboard.press('ControlOrMeta+KeyF');
  const find = window.getByRole('textbox', { name: /^(查找|Find|찾기)$/ });
  await expect(find).toBeFocused();
  await window.keyboard.type('mdneed');
  await window.keyboard.press('ControlOrMeta+A');
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(input).toHaveValue('mdneed');
});

// VSCode:无结果提示只在搜索完成时给出;结果之后被全部移除只更新计数
test('结果被全部移除后只显示 0 计数,不提示「未找到结果」', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'gone.md'), 'dismissneedle\n');
  const input = await openSearch(window);
  await input.fill('dismissneedle');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  const fileRow = resultsTree(window).getByRole('treeitem').first();
  await fileRow.click({ button: 'right' });
  await window.getByRole('menu').getByRole('menuitem', { name: /^(移除|Dismiss|해제)$/ }).click();
  await expect(resultsTree(window).getByRole('treeitem')).toHaveCount(0);
  await expect(window.locator(STATUS)).toHaveText(summary(0, 0));
  await expect(window.locator(STATUS)).not.toContainText(NO_RESULTS);
  await expect(window.locator('[data-testid=search-panel]').getByRole('button', { name: /(打开设置|Open Settings|설정 열기)/ })).toHaveCount(0);
});

test('Markdown 编辑模式:单击结果定位并高亮匹配、焦点留在结果树;双击选中匹配、焦点进编辑区、匹配滚入视图', async ({ window, workspaceRoot }) => {
  const parts = ['# Long doc', ''];
  for (let i = 0; i < 80; i++) parts.push(`Paragraph ${i} ${i === 70 ? 'has the **zebra** word' : 'is filler text'}.`, '');
  writeFileSync(path.join(workspaceRoot, 'long.md'), parts.join('\n'));
  await openWorkspaceFile(window, ['long.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm.locator('h1')).toHaveText('Long doc', { timeout: 10_000 });

  const input = await openSearch(window);
  await input.fill('zebra');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  // 单击:定位并用「当前匹配」高亮标出(不聚焦时 ProseMirror 不画 DOM 选区),焦点留在结果树
  await resultsTree(window).getByRole('treeitem').nth(1).click();
  await expect(pm.locator('.co-find-match-current')).toHaveText('zebra', { timeout: 10_000 });
  await window.waitForTimeout(300);
  await expect(resultsTree(window)).toBeFocused();
  // 双击:常驻打开,选中匹配、焦点进编辑区
  await resultsTree(window).getByRole('treeitem').nth(1).dblclick();
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString()), { timeout: 10_000 }).toBe('zebra');
  await expect.poll(() => pm.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  const scroller = window.locator('main .milkdown').locator('xpath=ancestor::div[contains(@class,"overflow-auto")][1]');
  await expect(async () => {
    const m = (await pm.locator('strong', { hasText: 'zebra' }).boundingBox())!;
    const s = (await scroller.boundingBox())!;
    expect(m.y).toBeGreaterThanOrEqual(s.y);
    expect(m.y + m.height).toBeLessThanOrEqual(s.y + s.height);
  }).toPass({ timeout: 3_000 });
  await window.screenshot({ path: test.info().outputPath('search-open-markdown.png') });
});

test('区分大小写 / 正则开关;非法正则提示', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'notes.md'), 'Alpha\nalpha beta\n');
  const input = await openSearch(window);
  await input.fill('ALPHA');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
  await toggle(window, /^(区分大小写|Match Case|대\/소문자 구분)$/).click();
  await expect(window.locator(STATUS)).toHaveText(NO_RESULTS, { timeout: 10_000 });
  await toggle(window, /^(区分大小写|Match Case|대\/소문자 구분)$/).click();
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
  // ⌥⌘C(Windows / Linux Alt+C)在查询框里切换区分大小写,与编辑器查找同一组键;tooltip 带快捷键
  const caseToggle = toggle(window, /^(区分大小写|Match Case|대\/소문자 구분)$/);
  await expect(caseToggle).toHaveAttribute('title', process.platform === 'darwin' ? / \(⌥⌘C\)$/ : / \(Alt\+C\)$/);
  await input.press(process.platform === 'darwin' ? 'Meta+Alt+KeyC' : 'Alt+KeyC');
  await expect(caseToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(window.locator(STATUS)).toHaveText(NO_RESULTS, { timeout: 10_000 });
  await input.press(process.platform === 'darwin' ? 'Meta+Alt+KeyC' : 'Alt+KeyC');
  await expect(caseToggle).toHaveAttribute('aria-pressed', 'false');
  // 选项 toggle 顺序 / 字形同终端与编辑器查找(Aa / ab / .*);按下态有主色描边(design IconButton[aria-pressed=true])
  await expect(window.locator('[data-testid=search-panel] [role=group] button')).toHaveText(['Aa', 'ab', '.*']);
  const shadow = () => caseToggle.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(await shadow()).toBe('none');
  await input.press(process.platform === 'darwin' ? 'Meta+Alt+KeyC' : 'Alt+KeyC');
  await expect(caseToggle).toHaveAttribute('aria-pressed', 'true');
  expect(await shadow()).not.toBe('none');
  await input.press(process.platform === 'darwin' ? 'Meta+Alt+KeyC' : 'Alt+KeyC');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });

  await toggle(window, /^(使用正则表达式|Use Regular Expression|정규식 사용)$/).click();
  await input.fill('al(pha|x) be');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  await input.fill('a(');
  await expect(window.locator(STATUS)).toHaveText(/(正则表达式无效|Invalid regular expression|잘못된 정규식)/i);
  await expect(input).toHaveAttribute('aria-invalid', 'true');
});

test('包含 / 排除的文件', async ({ window }) => {
  const input = await openSearch(window);
  await input.fill('export const');
  await expect(window.locator(STATUS)).toHaveText(summary(2, 2), { timeout: 10_000 });
  await window.getByRole('button', { name: /(切换搜索详细信息|Toggle Search Details|검색 세부 정보)/ }).click();
  const include = window.getByRole('textbox', { name: /(包含的文件|files to include|포함할 파일)/ });
  const exclude = window.getByRole('textbox', { name: /(排除的文件|files to exclude|제외할 파일)/ });
  await include.fill('b.ts');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  await expect(resultsTree(window).getByRole('treeitem').first()).toContainText('b.ts');
  await include.fill('src');
  await exclude.fill('a.ts');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  await exclude.fill('*.ts');
  await expect(window.locator(STATUS)).toHaveText(NO_RESULTS, { timeout: 10_000 });
});

test('新查询取代在途查询:只显示最后一次查询的结果', async ({ window, workspaceRoot }) => {
  for (let i = 0; i < 300; i += 1) writeFileSync(path.join(workspaceRoot, `f${i}.txt`), `first-${i}\nsecond-${i}\n`);
  const input = await openSearch(window);
  await input.fill('first');
  await input.press('Enter');
  await input.fill('second-7');
  await input.press('Enter');
  // second-7 / second-70..79 / second-700? 只有 0..299:second-7, second-70..79 = 11 个文件
  await expect(window.locator(STATUS)).toHaveText(summary(11, 11), { timeout: 15_000 });
  await window.waitForTimeout(500);
  await expect(window.locator(STATUS)).toHaveText(summary(11, 11));
  await expect(resultsTree(window).locator('mark').filter({ hasText: /^first/ })).toHaveCount(0);
});

test('编辑器单行选区带入查询框', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const line = window.locator('.cm-content .cm-line').first();
  await expect(line).toHaveText('export const a = 1;', { timeout: 10_000 });
  await line.getByText('export const a = 1;').dblclick({ position: { x: 5, y: 5 } });
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('export');
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(input).toHaveValue('export');
  await expect(window.locator(STATUS)).toHaveText(summary(2, 2), { timeout: 10_000 });
});

// VSCode getSelectionTextFromEditor 从 model 取选区文本(第 149 轮):不可见字符原样带入(不是显示占位 `•`);
// 选区跨折叠 = 实际多行 → 不带入(不是折叠行的显示文字 `function alpha() {…}`)
test('编辑器选区按文档文本带入:零宽字符原样;跨折叠的选区不带入', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'zw.ts'), 'ab​cd');
  writeFileSync(path.join(workspaceRoot, 'fold.ts'), 'function alpha() {\n  x();\n}\n');
  await openWorkspaceFile(window, ['zw.ts']);
  const line = window.locator('main .cm-content .cm-line').first();
  await expect(line).toContainText('cd', { timeout: 10_000 });
  await line.click();
  await window.keyboard.press('ControlOrMeta+A');
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = window.getByRole('textbox', { name: QUERY });
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(input).toHaveValue('ab​cd');

  await openWorkspaceFile(window, ['fold.ts']);
  const first = window.locator('main .cm-content .cm-line').first();
  await expect(first).toHaveText('function alpha() {', { timeout: 10_000 });
  await first.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+BracketLeft' : 'Control+Shift+BracketLeft');
  await expect(window.locator('main .cm-content .cm-line')).toHaveCount(2, { timeout: 10_000 });
  await window.keyboard.press('Shift+End');
  await expect
    .poll(() => window.evaluate(() => document.getSelection()?.toString() ?? ''))
    .toMatch(/^function alpha\(\) \{.+\}$/);
  await window.keyboard.press('ControlOrMeta+Shift+KeyF');
  await expect(input).toBeFocused({ timeout: 10_000 });
  await expect(input).toHaveValue('ab​cd');
});

test('已打开编辑器的未保存修改也能搜到(VSCode:内存内容覆盖磁盘结果)', async ({ window, workspaceRoot }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const line = window.locator('.cm-content .cm-line').first();
  await expect(line).toHaveText('export const a = 1;', { timeout: 10_000 });
  await line.click();
  await window.keyboard.press('End');
  await window.keyboard.type(' // unsavedZebra');
  await expect(line).toHaveText('export const a = 1; // unsavedZebra');
  const input = await openSearch(window);
  await input.fill('unsavedZebra');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  await expect(resultsTree(window).getByRole('treeitem').first()).toContainText('a.ts');
  // 磁盘上仍是旧内容(.ts 不自动保存)—— 结果来自内存
  expect(readFileSync(path.join(workspaceRoot, 'src', 'a.ts'), 'utf8')).not.toContain('unsavedZebra');
});

test('带 BOM 的 UTF-16 LE / BE 与 UTF-8 BOM 文件也能搜到;点击结果按正确编码打开并定位(BOM 不计入列号)', async ({
  window,
  workspaceRoot,
}) => {
  const text = 'line1\r\n    const bomNeedle = 3;\r\n';
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  const beBody = Buffer.from(text, 'utf16le');
  for (let i = 0; i + 1 < beBody.length; i += 2) [beBody[i], beBody[i + 1]] = [beBody[i + 1]!, beBody[i]!];
  writeFileSync(path.join(workspaceRoot, 'le.txt'), le);
  writeFileSync(path.join(workspaceRoot, 'be.txt'), Buffer.concat([Buffer.from([0xfe, 0xff]), beBody]));
  writeFileSync(path.join(workspaceRoot, 'bom8.txt'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`bomNeedle\n${text}`)]));
  const input = await openSearch(window);
  await input.fill('bomNeedle');
  await expect(window.locator(STATUS)).toHaveText(summary(3, 4), { timeout: 10_000 });
  const tree = resultsTree(window);
  const encodingItem = window.locator('footer [data-statusbar-encoding]');
  const cases: [string, string, string][] = [
    ['le.txt', 'UTF-16 LE', '    const bomNeedle = 3;|10'],
    ['be.txt', 'UTF-16 BE', '    const bomNeedle = 3;|10'],
    ['bom8.txt', 'UTF-8 with BOM', 'bomNeedle|0'],
  ];
  for (const [name, label, at] of cases) {
    // 打开的编辑器可能盖住搜索面板(同一 dock 组):⇧⌘F 切回(结果保留)
    if (name !== cases[0]![0]) await openSearch(window);
    const fileRow = tree.getByRole('treeitem', { name: new RegExp(`^${name.replace('.', '\\.')}`) }).first();
    await expect(fileRow).toBeVisible();
    // 文件行之后的第一条匹配
    const rows = tree.getByRole('treeitem');
    const idx = await rows.evaluateAll((els, n) => els.findIndex((e) => e.getAttribute('aria-level') === '1' && e.textContent?.startsWith(n)), name);
    // 双击:常驻打开并聚焦编辑器(单击焦点留在结果树,见首个用例)
    await rows.nth(idx + 1).dblclick();
    await expect
      .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
      .toMatch(new RegExp(`${name.replace('.', '\\.')}$`));
    await expect(encodingItem).toHaveText(label);
    await expect.poll(() => caret(window), { timeout: 10_000 }).toBe(at);
    await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('bomNeedle');
  }
});

// 第 278 轮 B1:VSCode focusNextSearchResult 先 openSearchView(不聚焦)再 selectNextMatch —— 搜索视图被同侧栏组的运行和调试
// 遮住、或整个关掉后,F4 也把它露出来;匹配以预览方式打开并聚焦编辑器
test('F4:搜索视图被运行和调试遮住 / 已关闭时先显示搜索视图,再打开下一个匹配', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'f4.ts'), 'f4one qzxf4needle\nf4two qzxf4needle\n');
  const input = await openSearch(window);
  await input.fill('qzxf4needle');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
  const panel = window.locator('[data-testid=search-panel]');
  await window.keyboard.press('ControlOrMeta+Shift+KeyD');
  await expect(panel).toBeHidden({ timeout: 10_000 });
  await window.keyboard.press('F4');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => caret(window), { timeout: 10_000 }).toBe('f4one qzxf4needle|6');
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('qzxf4needle');
  await expect.poll(() => window.evaluate(() => !!document.activeElement?.closest('main .cm-content'))).toBe(true);
  // 关掉搜索视图 → F4 重新打开它(结果保留),下一个匹配
  await window.getByRole('button', { name: /^(关闭 搜索|Close Search|검색 닫기)$/ }).click();
  await expect(panel).toHaveCount(0, { timeout: 10_000 });
  await window.keyboard.press('F4');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => caret(window), { timeout: 10_000 }).toBe('f4two qzxf4needle|6');
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('qzxf4needle');
});

// 第 278 轮 B2:结果过时(文件已变短),行号超出当前行数 → 夹到最后一行(同搜索编辑器 / ⌘P「文件:行」),不停在文件开头
test('结果行号超出文件当前行数:打开时夹到最后一行', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'src', 'shrink.ts');
  writeFileSync(file, 'a1\na2\na3\na4\n    qzxshrink\n');
  const input = await openSearch(window);
  await input.fill('qzxshrink');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  writeFileSync(file, 'top\nend');
  await resultsTree(window).getByRole('treeitem').nth(1).dblclick();
  await expect.poll(() => caret(window), { timeout: 10_000 }).toBe('end|3');
});

// 第 278 轮 B3:只用 \r 换行的文件按 \r 拆行(同编辑器 / VSCode TextModel):行号、列号、预览与编辑器一致
test('只用 \\r 换行的文件:结果行号 / 预览与编辑器一致,打开定位到命中', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'src', 'cr.txt'), 'aaa\rbbb\rccc qzxcrneedle\rddd\r');
  const input = await openSearch(window);
  await input.fill('qzxcrneedle');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  const match = resultsTree(window).getByRole('treeitem').nth(1);
  await expect(match).toContainText('ccc qzxcrneedle');
  await expect(match).not.toContainText('bbb');
  await match.dblclick();
  await expect.poll(() => caret(window), { timeout: 10_000 }).toBe('ccc qzxcrneedle|4');
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('qzxcrneedle');
});

// 第 347 轮 B:编辑结果文件后活动行按序号保留 → 前面多出一个匹配就指向别的匹配。VSCode 结果树按 Match.id(资源 + range + 命中文本)
// 保留选择:needle2 行列没变,仍是它。
test('结果文件被编辑、前面多出一个匹配:活动行仍是原来选中的匹配', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'act.ts'), 'x\nqzxact1\nx\nqzxact2\n');
  await openWorkspaceFile(window, ['act.ts']);
  const firstLine = window.locator('main .cm-content .cm-line').first();
  await expect(firstLine).toHaveText('x', { timeout: 10_000 });
  const input = await openSearch(window);
  await input.fill('qzxact');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 2), { timeout: 10_000 });
  const tree = resultsTree(window);
  await tree.getByRole('treeitem').nth(2).click();
  await expect(tree.locator('[role=treeitem][aria-selected=true]')).toHaveText('qzxact2');
  await firstLine.click();
  await window.keyboard.press('Home');
  await window.keyboard.type('qzxact0 ');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 3), { timeout: 10_000 });
  await window.waitForTimeout(800);
  await expect(tree.locator('[role=treeitem][aria-selected=true]')).toHaveText('qzxact2');
});

// 第 347 轮 B:未保存的无标题编辑器内容不参与搜索。VSCode getLocalResults 遍历所有已打开的文本模型(untitled 明确放行)。
test('未保存的无标题编辑器参与搜索:结果显示 tab 名,单击切回该 tab 并选中匹配', async ({ window }) => {
  await waitForTestHooks(window);
  await window.locator('body').click({ position: { x: 1, y: 1 } }).catch(() => {});
  await window.keyboard.press('ControlOrMeta+n');
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toBe('untitled:Untitled-1');
  await expect.poll(() => window.evaluate(() => !!document.activeElement?.closest('main .cm-content'))).toBe(true);
  await window.keyboard.type('qzxuntneedle here');
  const input = await openSearch(window);
  await input.fill('qzxuntneedle');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  const tree = resultsTree(window);
  await expect(tree.getByRole('treeitem').first()).toHaveAttribute('title', /^(Untitled-1|无标题-1|제목 없음-1)$/);
  await openWorkspaceFile(window, ['README.md']);
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toMatch(/README\.md$/);
  await openSearch(window);
  await tree.getByRole('treeitem').nth(1).dblclick();
  await expect
    .poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId()), { timeout: 10_000 })
    .toBe('untitled:Untitled-1');
  await expect.poll(() => caret(window), { timeout: 10_000 }).toBe('qzxuntneedle here|0');
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('qzxuntneedle');
});

// ⌥ 单击(VSCode sideBySide + preserveFocus):侧边打开、活动编辑器组不变。文件搜索后被外部改成 Latin-1(未打开的结果不实时移除)→
// 打开时弹编码选择器;选定后按编码重开到侧边组 —— 此前重开把侧边组设为活动组且不再还原。BDD: src/__tests__/editor-text-encoding/
test('⌥ 单击结果在侧边打开非 UTF-8 文件:选编码后侧边组打开它,活动编辑器仍是原来的', async ({ window, workspaceRoot }) => {
  const lat = path.join(workspaceRoot, 'src', 'lat.txt');
  writeFileSync(lat, 'alpha\nzqxLatin cafe\n');
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await expect.poll(() => window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId())).toMatch(/a\.ts$/);
  const input = await openSearch(window);
  await input.fill('zqxLatin');
  await expect(window.locator(STATUS)).toHaveText(summary(1, 1), { timeout: 10_000 });
  writeFileSync(lat, Buffer.from('alpha\nzqxLatin caf\xe9\n', 'latin1'));
  await resultsTree(window).getByRole('treeitem').nth(1).click({ modifiers: ['Alt'] });
  const pick = window.locator('.wm-modal-content [data-encoding-pick="windows1252"]');
  await expect(pick).toBeVisible({ timeout: 10_000 });
  await pick.click();
  await expect(window.locator('.cm-content').filter({ hasText: 'zqxLatin café' })).toBeVisible({ timeout: 10_000 });
  await window.waitForTimeout(500);
  expect(await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId())).toMatch(/a\.ts$/);
});
