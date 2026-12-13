// Markdown 编辑模式(Milkdown)的表格与结构化编辑(第七十二轮审计 B 组 1 / 2 / 3 / 4 / 5 / 7 / 8):
//  - 单元格里粘贴多行纯文本 / 纯文本列表 / 多段 HTML → 保存、重开后表格行列不变;
//  - 点击另一个单元格的文字 → 光标在点击处,打字不替换整格;
//  - 段首 Tab 不写出 `&#x20;`;格内回车到下一行;宽表格自己横向滚动、Tab 到最后一列时露出来;
//  - 任务勾选框的读屏语义与 ⌘Enter 切换;⌥↑ 移动列表项。
// 见 src/__tests__/milkdown-table-editing/、src/__tests__/milkdown-list-keys/。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import {
  EDITOR_MODE_EDIT,
  EDITOR_MODE_PREVIEW,
  EDITOR_UNSAVED_CHANGES_SELECTOR,
  editorModeButton,
  openWorkspaceFile,
} from './helpers/editor';
import { en } from '../../electron/shared/i18n-locales/en';
import { ko } from '../../electron/shared/i18n-locales/ko';
import { zh } from '../../electron/shared/i18n-locales/zh';

const PM = 'main .milkdown .ProseMirror';

async function openInEdit(window: Page, workspaceRoot: string, name: string, content: string): Promise<string> {
  const file = path.join(workspaceRoot, name);
  writeFileSync(file, content);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  return file;
}

async function save(window: Page): Promise<void> {
  await window.keyboard.press('ControlOrMeta+KeyS');
}

/**
 * 点在元素文字末尾(右缘内侧)再按 End。先等布局稳定再取坐标:格内公式先显示原文(.continuo-math-pending)、KaTeX 懒加载后
 * 补渲、字体到位后再微调,同列宽度随之变化(实测 473.6 → 456.5 → 461.7px);用变化前的坐标点右缘会落进相邻格。
 */
async function caretAtEnd(window: Page, target: Locator): Promise<void> {
  await target.evaluate(async (el) => {
    await document.fonts.ready;
    let prev = '';
    // 没有待渲染的公式,且连续两帧位置尺寸不变
    for (let same = 0, frames = 0; same < 2 && frames < 300; frames += 1) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const r = el.getBoundingClientRect();
      const key = document.querySelector('.continuo-math-pending') ? '' : `${r.x},${r.y},${r.width},${r.height}`;
      same = key !== '' && key === prev ? same + 1 : 0;
      prev = key;
    }
  });
  const box = (await target.boundingBox())!;
  await window.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await window.keyboard.press('End');
}

/** 向焦点元素派发带剪贴板数据的 paste 事件(不碰系统剪贴板)。 */
async function paste(window: Page, data: Record<string, string>): Promise<void> {
  await window.evaluate((d) => {
    const dt = new DataTransfer();
    for (const [k, v] of Object.entries(d)) dt.setData(k, v);
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, data);
}

/** 编辑区第一张表的各行各格文字。 */
function tableRows(window: Page): Promise<string[][]> {
  return window
    .locator(`${PM} table.children tr`)
    .evaluateAll((trs) => trs.map((tr) => [...tr.children].map((c) => (c as HTMLElement).innerText.trim())));
}

const TABLE_DOC = ['# T', '', '| Name | Value |', '| --- | --- |', '| apple | 100 |', '| banana | 200 |', '', 'tail', ''].join('\n');

test('单元格里粘贴多行纯文本 / 列表 / 多段 HTML:保存、重开后表格行列不变,分隔行原样', async ({ window, workspaceRoot }) => {
  const cases: ReadonlyArray<readonly [string, Record<string, string>, string]> = [
    ['a.md', { 'text/plain': 'line1\nline2\nline3' }, 'appleline1 line2 line3'],
    ['b.md', { 'text/plain': '- item1\n- item2' }, 'appleitem1 item2'],
    ['c.md', { 'text/plain': 'para1\n\npara2', 'text/html': '<p>para1</p><p>para2</p>' }, 'applepara1 para2'],
    // 第 281 轮 A1:网页 `<pre>` 代码末尾的单个换行不成多出的空格
    ['d.md', { 'text/plain': 'x\n\ny', 'text/html': '<pre><code>x\n</code></pre><p>y</p>' }, 'applex y'],
  ];
  for (const [name, data, cell] of cases) {
    const file = await openInEdit(window, workspaceRoot, name, TABLE_DOC);
    await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^apple$/ }));
    await paste(window, data);
    const expected = [
      ['Name', 'Value'],
      [cell, '100'],
      ['banana', '200'],
    ];
    await expect.poll(() => tableRows(window)).toEqual(expected);
    await save(window);
    await expect
      .poll(() => readFile(file, 'utf8'))
      .toBe(['# T', '', '| Name | Value |', '| --- | --- |', `| ${cell} | 100 |`, '| banana | 200 |', '', 'tail', ''].join('\n'));
    // 重开(预览):同样的行列
    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await expect.poll(() => tableRows(window)).toEqual(expected);
  }
});

test('点击另一个单元格的文字:光标在点击处,打字插入而不是替换整格;回车到下一行同列', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(
    window,
    workspaceRoot,
    'click.md',
    ['| Name | Value |', '| :--- | ---: |', '| hello world foo | 1 |', '| b | 2 |', '', 'tail', ''].join('\n'),
  );
  await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^b$/ }));
  const td = window.locator(`${PM} td`, { hasText: 'hello world foo' });
  const box = (await td.boundingBox())!;
  await window.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => window.evaluate(() => document.getSelection()!.toString())).toBe('');
  await window.keyboard.type('Q');
  await expect(td).toContainText('hello');
  await expect(td).toContainText('foo');
  await expect(td).toContainText('Q');
  // 格内回车:到下一行同一列,不跳出表格
  await window.keyboard.press('Enter');
  await window.keyboard.type('E');
  await expect.poll(() => tableRows(window)).toEqual([
    ['Name', 'Value'],
    [expect.stringContaining('Q'), '1'],
    ['bE', '2'],
  ]);
  await expect(window.locator(`${PM} > p`)).toHaveText(['tail']);
  await save(window);
  await expect.poll(async () => (await readFile(file, 'utf8')).split('\n')[3]).toBe('| bE | 2 |');
});

test('段首 Tab 不写出 `&#x20;`;⌥↑ 移动列表项;任务勾选框是 checkbox,⌘Enter 切换', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(
    window,
    workspaceRoot,
    'list.md',
    ['# L', '', 'Para text here', '', '1. first', '2. second', '', '- [ ] todo one', '', 'tail', ''].join('\n'),
  );
  const para = window.locator(`${PM} p`, { hasText: /^Para text here$/ });
  const pb = (await para.boundingBox())!;
  await window.mouse.click(pb.x + 2, pb.y + pb.height / 2);
  await window.keyboard.press('Home');
  await window.keyboard.press('Tab');
  await caretAtEnd(window, window.locator(`${PM} li p`, { hasText: /^second$/ }));
  await window.keyboard.press('Alt+ArrowUp');
  const box = window.locator(`${PM} li .label-wrapper[role="checkbox"]`);
  await expect(box).toHaveCount(1);
  await expect(box).toHaveAttribute('aria-checked', 'false');
  await expect(box).toHaveAttribute('aria-label', /^(任务已完成|Task done|작업 완료)$/);
  await caretAtEnd(window, window.locator(`${PM} li p`, { hasText: /^todo one$/ }));
  await window.keyboard.press('ControlOrMeta+Enter');
  await expect(box).toHaveAttribute('aria-checked', 'true');
  await save(window);
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toBe(['# L', '', 'Para text here', '', '1. second', '2. first', '', '- [x] todo one', '', 'tail', ''].join('\n'));
});

test('宽表格:表格自己横向滚动(整篇不横移),Tab 到最后一列时所在格露出来', async ({ window, workspaceRoot }) => {
  const cols = 12;
  const row = (f: (i: number) => string): string => `| ${Array.from({ length: cols }, (_, i) => f(i)).join(' | ')} |`;
  await openInEdit(
    window,
    workspaceRoot,
    'wide.md',
    ['# W', '', row((i) => `Column${i}`), row(() => '---'), row((i) => `value-long-text-${i}`), '', 'tail', ''].join('\n'),
  );
  const info = () =>
    window.locator(`${PM} .milkdown-table-block .table-wrapper`).evaluate((w) => {
      const cs = getComputedStyle(w);
      const pm = w.closest('.ProseMirror')!;
      let docScroll = 0;
      for (let e: Element | null = pm; e; e = e.parentElement) docScroll = Math.max(docScroll, e.scrollLeft);
      const last = w.querySelector('tbody tr:nth-child(2) td:last-child')!.getBoundingClientRect();
      const box = w.getBoundingClientRect();
      return {
        overflowX: cs.overflowX,
        scrolls: w.scrollWidth > w.clientWidth,
        docScroll,
        lastVisible: last.right <= box.right + 1 && last.left >= box.left - 1,
      };
    });
  await expect.poll(info).toMatchObject({ overflowX: 'auto', scrolls: true, docScroll: 0, lastVisible: false });
  await window.locator(`${PM} td`).first().click();
  for (let i = 0; i < cols - 1; i += 1) await window.keyboard.press('Tab');
  await expect.poll(info).toMatchObject({ docScroll: 0, lastVisible: true });
});

// 第七十三轮审计 A1:格内 `$|x|$` 此前写不回去 → 整张表写回原文,另一格的改动保存后丢失
test('格内粘贴 `$|x|$` 后在另一格打字:保存后两处都在、表格结构不变;重开一致', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'math.md', TABLE_DOC);
  await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^apple$/ }));
  await paste(window, { 'text/plain': '$|x|$' });
  await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^banana$/ }));
  await window.keyboard.type('XYZ');
  await save(window);
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toBe(['# T', '', '| Name | Value |', '| --- | --- |', '| apple$\\|x\\|$ | 100 |', '| bananaXYZ | 200 |', '', 'tail', ''].join('\n'));
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect.poll(async () => (await tableRows(window)).map((r) => r.length)).toEqual([2, 2, 2]);
  await expect.poll(async () => (await tableRows(window))[2]).toEqual(['bananaXYZ', '200']);
});

// 第七十四轮审计 A1:格内打 `a|b `(`|` 接空格)此前整张表写不出 —— 保存后磁盘仍是原文、另一格的改动也丢,反复提示「无法保存」
test('格内打 `a|b ` 后另一格打字:保存成 `a\\|b`(格尾空格不写),两处都在、不再脏;没有「无法保存」提示', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'pipe.md', TABLE_DOC);
  await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^apple$/ }));
  await window.keyboard.type('a|b ');
  await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^banana$/ }));
  await window.keyboard.type('XYZ');
  await save(window);
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toBe(['# T', '', '| Name | Value |', '| --- | --- |', '| applea\\|b | 100 |', '| bananaXYZ | 200 |', '', 'tail', ''].join('\n'));
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  const unsaved = [en, zh, ko].map((cat) => (cat as Record<string, string>)['panels.editor.md.table.unsavedEdits']!);
  for (const text of unsaved) await expect(window.getByText(text, { exact: true })).toHaveCount(0);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect.poll(() => tableRows(window)).toEqual([
    ['Name', 'Value'],
    ['applea|b', '100'],
    ['bananaXYZ', '200'],
  ]);
});

// 第七十三轮审计 A2 / A3:格内粘贴表格此前把原表拆成多张;删末行后光标跳出表格
test('格内粘贴 HTML 表格按格覆盖、不拆表,光标在最后一格;⇧⌘⌫ 删末行后光标在上一行同列', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'paste-table.md', TABLE_DOC);
  await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^banana$/ }));
  await paste(window, {
    'text/html': '<table><tbody><tr><td>X</td><td>Y</td></tr><tr><td>P</td><td>Q</td></tr></tbody></table>',
    'text/plain': 'X\tY\nP\tQ',
  });
  await expect(window.locator(`${PM} table.children`)).toHaveCount(1);
  await expect.poll(() => tableRows(window)).toEqual([
    ['Name', 'Value'],
    ['apple', '100'],
    ['X', 'Y'],
    ['P', 'Q'],
  ]);
  // 粘完光标在最后一格末尾(不是格选区:接着打字不清掉其余格子)
  await window.keyboard.type('2');
  await expect.poll(() => tableRows(window)).toEqual([
    ['Name', 'Value'],
    ['apple', '100'],
    ['X', 'Y'],
    ['P', 'Q2'],
  ]);
  await window.keyboard.press('ControlOrMeta+Shift+Backspace');
  await window.keyboard.type('!');
  await expect.poll(() => tableRows(window)).toEqual([
    ['Name', 'Value'],
    ['apple', '100'],
    ['X', 'Y!'],
  ]);
  await save(window);
  await expect
    .poll(() => readFile(file, 'utf8'))
    .toBe(['# T', '', '| Name | Value |', '| --- | --- |', '| apple | 100 |', '| X | Y! |', '', 'tail', ''].join('\n'));
});

// 第九十一轮审计 B:选区从表格前的段落跨进表头后 Backspace,此前表头行剩 0 个格,保存时整表写回原文并提示「无法保存」、文件保持未保存,
// 之后粘贴抛 `Called contentMatchAt on a node with invalid content`
// 第一百三十五轮审计 B3
test('列表项 / 引用里的表格 ⌥⌘Enter 加一行:保存后分隔行与未改的行原样,只多出新行', async ({ window, workspaceRoot }) => {
  const docs: ReadonlyArray<readonly [string, string]> = [
    ['nested-list.md', '- item\n\n  | Name | Value |\n  | --- | :-: |\n  | apple | 100 |\n  | banana | 200 |\n\n- other\n'],
    ['nested-quote.md', '> |Name|Value|\n> |---|:-:|\n> |apple|100|\n> |banana|200|\n\ntail\n'],
  ];
  for (const [name, doc] of docs) {
    const file = await openInEdit(window, workspaceRoot, name, doc);
    await caretAtEnd(window, window.locator(`${PM} td`, { hasText: /^100$/ }));
    await window.keyboard.press('ControlOrMeta+Alt+Enter');
    await window.keyboard.type('NEW');
    await expect.poll(() => tableRows(window)).toEqual([
      ['Name', 'Value'],
      ['apple', '100'],
      ['', 'NEW'],
      ['banana', '200'],
    ]);
    await save(window);
    await expect(async () => {
      const lines = (await readFile(file, 'utf8')).split('\n');
      expect(lines.filter((l) => l.includes('NEW'))).toHaveLength(1);
      expect(lines.filter((l) => !l.includes('NEW'))).toEqual(doc.split('\n'));
    }).toPass({ timeout: 5_000 });
  }
});

test('选区从段落跨进表头后 Backspace:表格行列与对齐不变,保存成功;之后粘贴无异常', async ({ window, workspaceRoot }) => {
  const errors: string[] = [];
  window.on('pageerror', (e) => errors.push(e.message));
  const doc = ['para mid', '', '| Name | Value |', '| :--- | ----: |', '| qq | 1 |', '', 'tail', ''].join('\n');
  const file = await openInEdit(window, workspaceRoot, 'cross.md', doc);
  // DOM 选区:「para」后 → 表头「Va」后(同拖选)
  await window.evaluate((pm) => {
    const root = document.querySelector(pm) as HTMLElement;
    root.focus();
    const find = (needle: string): [Node, number] => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(needle);
        if (i >= 0) return [n, i + needle.length];
      }
      throw new Error(`not found ${needle}`);
    };
    const [an, ao] = find('para');
    const [bn, bo] = find('Va');
    document.getSelection()!.setBaseAndExtent(an, ao, bn, bo);
  }, PM);
  await expect.poll(() => window.evaluate(() => document.getSelection()!.toString())).toContain('mid');
  await window.keyboard.press('Backspace');
  await expect.poll(() => tableRows(window)).toEqual([
    ['', 'lue'],
    ['qq', '1'],
  ]);
  await expect(window.locator(`${PM} > p`).first()).toHaveText('para');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toMatch(/^para\n\n\| +\| lue \|\n\| :--- \| ----: \|\n\| qq \| 1 \|\n\ntail\n$/);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  const unsaved = [en, zh, ko].map((cat) => (cat as Record<string, string>)['panels.editor.md.table.unsavedEdits']!);
  for (const text of unsaved) await expect(window.getByText(text, { exact: true })).toHaveCount(0);
  // 光标在表头「lue」末尾,粘贴文字,再粘贴表格(按格覆盖)
  await caretAtEnd(window, window.locator(`${PM} th`, { hasText: /^lue$/ }));
  await paste(window, { 'text/plain': 'Z' });
  await expect.poll(() => tableRows(window)).toEqual([
    ['', 'lueZ'],
    ['qq', '1'],
  ]);
  await paste(window, { 'text/plain': '| p | q |\n| - | - |\n| 7 | 8 |' });
  await expect.poll(() => tableRows(window)).toEqual([
    ['', 'p', 'q'],
    ['qq', '7', '8'],
  ]);
  expect(errors).toEqual([]);
});

// 第七十三轮审计 A6:段落里 ⇧Tab 此前把焦点移出编辑区
test('段落里 ⇧Tab:焦点留在编辑区,文档不变', async ({ window, workspaceRoot }) => {
  await openInEdit(window, workspaceRoot, 'stab.md', 'para one\n');
  await caretAtEnd(window, window.locator(`${PM} p`, { hasText: /^para one$/ }));
  await window.keyboard.press('Shift+Tab');
  await window.keyboard.type('Z');
  await expect(window.locator(`${PM} p`)).toHaveText(['para oneZ']);
  await expect.poll(() => window.evaluate(() => !!document.activeElement?.closest('.ProseMirror'))).toBe(true);
});

// 第七十五轮审计 A1:不规整表格(某行格数多于表头,常见来路是行内代码里的 `|`)锁在源码模式 —— 选编辑模式也用 CodeMirror 打开并
// 提示原因;源码里改一处保存,只多那一个字(编辑模式会把各行补齐到矩形,未改的行整行换列)。
test('不规整表格:选编辑模式仍用源码模式打开并提示;改一处保存只多那一个字', async ({ window, workspaceRoot }) => {
  const doc = '| h1 | h2 |\n|---|---|\n| a | b |\n| `x|y` | z |\n';
  const file = path.join(workspaceRoot, 'irregular.md');
  writeFileSync(file, doc);
  await openWorkspaceFile(window, ['irregular.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  // 选编辑模式先确认(同 frontmatter):说明里点明不规整表格;取消 → 仍是源码模式
  const dialog = window.getByRole('dialog', { name: new RegExp([en, zh, ko].map((l) => l['panels.editor.milkdownUnsafe.modalTitle'].replace(/[?]/g, '\\?')).join('|')) });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  const text = (await dialog.textContent()) ?? '';
  expect([en, zh, ko].some((l) => text.includes(l['panels.editor.milkdownUnsafe.modalBody']))).toBe(true);
  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(window.locator(PM)).toHaveCount(0);
  const cm = window.locator('main .cm-content');
  await expect(cm).toContainText('| a | b |');
  await cm.getByText('| a | b |').click();
  await window.keyboard.press('End');
  await window.keyboard.press('ArrowLeft');
  await window.keyboard.press('ArrowLeft');
  await window.keyboard.type('Q');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe(doc.replace('| a | b |', '| a | bQ |'));
});

// 第八十轮审计 A 组之一:Milkdown 解析器带 remark-math,引用里的 `$$` 公式块结束后紧接的表格是顶层表格(纯 GFM 下是惰性续行、
// 没有表格)—— 这张不规整表格同样锁源码模式:选编辑模式先确认,取消后仍是源码模式。
test('引用里的公式块后紧接不规整表格:选编辑模式先确认,取消仍是源码模式', async ({ window, workspaceRoot }) => {
  writeFileSync(
    path.join(workspaceRoot, 'math-quote.md'),
    '> 质能方程:\n>\n> $$\n> E = mc^2\n> $$\n| 名称 | 值 |\n|---|---|\n| a | b | c |\n| d | e |\n',
  );
  await openWorkspaceFile(window, ['math-quote.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const dialog = window.getByRole('dialog', { name: new RegExp([en, zh, ko].map((l) => l['panels.editor.milkdownUnsafe.modalTitle'].replace(/[?]/g, '\\?')).join('|')) });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(window.locator(PM)).toHaveCount(0);
  await expect(window.locator('main .cm-content')).toContainText('| a | b | c |');
});

// 第七十六轮审计 A1:规整表格后紧接下一个列表项 / 标题(GFM 里表格到此结束)不是不规整表格 —— 选编辑模式直接进编辑模式,不弹确认
test('规整表格后紧接列表项 / 标题:选编辑模式直接进编辑模式', async ({ window, workspaceRoot }) => {
  const doc = '- | a | b |\n  |---|---|\n  | 1 | 2 |\n- next item\n\n| c | d |\n|---|---|\n| 3 | 4 |\n# Heading\n';
  await openInEdit(window, workspaceRoot, 'regular-tables.md', doc);
  await expect(window.getByRole('dialog')).toHaveCount(0);
  await expect(window.locator(`${PM} table.children`)).toHaveCount(2);
  await expect(window.locator(`${PM} h1`)).toHaveText('Heading');
});

// 第七十九轮审计 A 组之二:不规整表格的权威判定是整篇 GFM 解析,长文档输入时延后到停止输入之后。刚打完字就选编辑模式照样确认;
// 编辑模式下停在源码的长文档改规整后,确认前仍是源码模式 + 提示,确认后进编辑模式。缩进代码行 `    > …` 是代码不是引用。
test('长文档里刚打完字就选编辑模式照样确认;在源码里改规整后留在源码并提示可切换,点了才进编辑模式', async ({ window, workspaceRoot }) => {
  const prose = 'Long prose paragraph to make the document long enough for deferred checks.\n\n'.repeat(400);
  // 表格后紧接列表项(GFM 里表格到此结束):文本快判始终是候选,结论要靠整篇解析
  // (缩进代码块之后的 `2) Name | Role` 是有序列表项、不是表头 —— CommonMark,见 src/__tests__/milkdown-list-integrity/)
  const doc = `${prose}# Build\n\n    > npm run build\n\nName | Role\n--|--\nAlice | admin\n- note\n`;
  writeFileSync(path.join(workspaceRoot, 'long-table.md'), doc);
  writeFileSync(path.join(workspaceRoot, 'plain.md'), '# Plain\n\ntext\n');
  const dialog = window.getByRole('dialog', { name: new RegExp([en, zh, ko].map((l) => l['panels.editor.milkdownUnsafe.modalTitle'].replace(/[?]/g, '\\?')).join('|')) });
  const banner = window.getByText(new RegExp([en, zh, ko].map((l) => l['panels.editor.milkdownUnsafe.banner'].replace(/[.?()]/g, '\\$&')).join('|')));
  await openWorkspaceFile(window, ['long-table.md']);
  const cm = window.locator('main .cm-content');
  await expect(cm).toBeVisible({ timeout: 10_000 });
  // 光标到表格末行(`Alice | admin`)行尾
  const toLastRow = async (): Promise<void> => {
    await cm.click();
    await window.keyboard.press('ControlOrMeta+End');
    await window.keyboard.press('ArrowUp');
    await window.keyboard.press('ArrowUp');
    await window.keyboard.press('End');
  };
  await toLastRow();
  await window.keyboard.type(' | extra');
  await editorModeButton(window, EDITOR_MODE_EDIT).click(); // 不等防抖
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await window.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(window.locator(PM)).toHaveCount(0);

  // 先在另一个文件进编辑模式,再回到这个(不规整)文件:源码模式 + 提示
  await openWorkspaceFile(window, ['plain.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  await openWorkspaceFile(window, ['long-table.md']);
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(window.locator(PM)).toHaveCount(0);
  await toLastRow();
  await expect(cm).toContainText('Alice | admin | extra');
  for (let n = 0; n < ' | extra'.length; n += 1) await window.keyboard.press('Backspace');
  // 防抖期间(刚打完字)沿用上一版的不安全结论:仍是源码模式 + 提示,不改写文件
  await expect(banner).toBeVisible({ timeout: 200 });
  await expect(window.locator(PM)).toHaveCount(0);
  // 停止输入后确认:规整了 → 用户正在源码里输入,不自动换引擎(第八十二轮审计 A 组);提示改成可切换,点了才进编辑模式
  const resolved = window.getByText(new RegExp([en, zh, ko].map((l) => l['panels.editor.milkdownUnsafe.resolvedBanner'].replace(/[.?()]/g, '\\$&')).join('|')));
  await expect(resolved).toBeVisible({ timeout: 10_000 });
  await expect(window.locator(PM)).toHaveCount(0);
  await window
    .getByRole('button', { name: new RegExp(`^(${[en, zh, ko].map((l) => l['panels.editor.milkdownUnsafe.switchToEdit']).join('|')})$`) })
    .click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  await expect(banner).toHaveCount(0);
  await expect(resolved).toHaveCount(0);
  await expect(window.locator(`${PM} table.children`)).toHaveCount(1);
});
