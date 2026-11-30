// Markdown 编辑模式(Milkdown)里的结构性编辑保存后,文件读回的结构与编辑器一致(第九十一轮审计 B 组):
//  - 嵌套列表(无序 / 有序 / 任务)出现空的首个子项:父项不变二级标题、子列表不并进父段落;
//  - 往紧凑列表项粘贴多块 Markdown(段落 + 表格 + 段落):表格后的段落不并成表格行;
//  - 含 `$` / 反引号的裸链接所在段落拆段:`<…>` 里不加反斜杠,href 不变;
//  - 在 HTML 块所在行末打字:打的字另成一段,不并进原始 HTML。
// 见 src/__tests__/editor-milkdown-structure-writeback/。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW, editorModeButton, openWorkspaceFile } from './helpers/editor';

const PM = 'main .milkdown .ProseMirror';

async function openInEdit(window: Page, workspaceRoot: string, name: string, content: string): Promise<string> {
  const file = path.join(workspaceRoot, name);
  writeFileSync(file, content);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  return file;
}

/** 光标放在第一处文字 `needle` 的开头 / 末尾(DOM 选区,ProseMirror 经 selectionchange 读回)。 */
async function caretAt(window: Page, needle: string, atEnd: boolean): Promise<void> {
  await window.locator(PM).getByText(needle).first().click();
  await window.evaluate(
    ({ sel, needle, atEnd }) => {
      const root = document.querySelector(sel) as HTMLElement;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(needle);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i + (atEnd ? needle.length : 0));
        range.collapse(true);
        const s = document.getSelection()!;
        s.removeAllRanges();
        s.addRange(range);
        return;
      }
      throw new Error(`找不到 ${needle}`);
    },
    { sel: PM, needle, atEnd },
  );
  await expect
    .poll(() => window.evaluate(() => document.getSelection()?.anchorNode?.textContent ?? ''))
    .toContain(needle);
}

/** 构造 paste 事件(不碰系统剪贴板)。 */
async function pasteText(window: Page, text: string): Promise<void> {
  await window.evaluate(
    ({ sel, text }) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      document.querySelector(sel)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    { sel: PM, text },
  );
}

async function saved(window: Page, file: string, expected: string): Promise<void> {
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect.poll(() => readFile(file, 'utf8'), { timeout: 5_000 }).toBe(expected);
}

for (const [label, doc, expected] of [
  ['无序', '# Notes\n\n- parent\n  - child\n- other\n', '# Notes\n\n- parent\n\n  -\n  - child\n- other\n'],
  ['有序', '1. parent\n   1. child\n   2. child2\n2. other\n', '1. parent\n\n   1.\n   2. child\n   3. child2\n2. other\n'],
  ['任务', '- [ ] parent\n  - [ ] child\n', '- [ ] parent\n\n  -\n  - [ ] child\n'],
] as const) {
  test(`${label}嵌套列表首个子项开头回车 → 保存:父项不变标题、子列表不并进父段落`, async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'nested.md', doc);
    await caretAt(window, 'child', false);
    await window.keyboard.press('Enter');
    await saved(window, file, expected);
    // 按磁盘内容重新解析(预览):列表项里没有标题,子列表还在
    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await expect(window.locator(`${PM} li li`).first()).toBeVisible();
    await expect(window.locator(`${PM} li h2`)).toHaveCount(0);
  });
}

test('往紧凑列表项粘贴「段落 + 表格 + 段落」→ 保存:表格只有两行,后面的段落不并成表格行', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'paste.md', '- item\n- two\n');
  await caretAt(window, 'item', true);
  await pasteText(window, ' x\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nafter table');
  await saved(window, file, '- itemx\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n\n  after table\n- two\n');
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator(`${PM} table tr`)).toHaveCount(2);
  await expect(window.locator(`${PM} li p`).getByText('after table')).toBeVisible();
});

for (const url of ['https://exam$ple.com/p', 'https://example.com/a`b']) {
  test(`含 ${url.includes('$') ? '`$`' : '反引号'} 的裸链接所在段落拆段 → 保存:href 不变`, async ({ window, workspaceRoot }) => {
    // 拆出的新段走 remark:裸写不成立时写 `<url>`
    const file = await openInEdit(window, workspaceRoot, 'link.md', `First part. Bare ${url} link cost $5 and $x$\n`);
    await caretAt(window, 'First part.', true);
    await window.keyboard.press('Enter');
    await saved(window, file, `First part.\n\nBare <${url}> link cost $5 and $x$\n`);
    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await expect(window.locator(`${PM} a`)).toHaveAttribute('href', url);
  });
}

test('在 HTML 块所在行末打字 → 保存:打的字另成一段,原始 HTML 不变', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'html.md', '<div align="center">\n  <b>hi</b>\n</div>\n\npara\n');
  await caretAt(window, 'para', false);
  await window.keyboard.press('ArrowUp');
  await window.keyboard.press('End');
  await window.keyboard.type('typed');
  await saved(window, file, '<div align="center">\n  <b>hi</b>\n</div>\n\ntyped\n\npara\n');
});
