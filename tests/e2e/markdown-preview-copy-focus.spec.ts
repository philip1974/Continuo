// Markdown 预览:Tab 到链接 / 宽表格有焦点环;代码块「复制」在主窗口与 popout 子窗都写入剪贴板;预览选中复制得到渲染文字
//(编辑模式仍为 Markdown);文件开头切换编辑 / 源码 / 预览后停在文档顶(第二百轮 B 组)。
// BDD: src/__tests__/markdown-editor-style/、src/__tests__/editor-clipboard/、src/__tests__/markdown-mode-position/。
// 系统剪贴板经 main 进程 Electron clipboard 读写;每个断言前先写入已知值。
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import {
  EDITOR_MODE_EDIT,
  EDITOR_MODE_PREVIEW,
  EDITOR_MODE_SOURCE,
  editorModeButton,
  openWorkspaceFile,
} from './helpers/editor';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';

test.skip(process.platform !== 'darwin', '复制键位按 mac 写(⌘C)');

const PM = '.milkdown .ProseMirror';
const readClipboard = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText());
const writeClipboard = (app: ElectronApplication, text: string) => app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);

async function openPreview(window: Page, workspaceRoot: string, name: string, content: string): Promise<void> {
  writeFileSync(path.join(workspaceRoot, name), content);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator(`main ${PM}[contenteditable="false"]`)).toBeVisible({ timeout: 10_000 });
}

/** 当前焦点元素的标签 / 类名与计算后的 outline。 */
function focusedOutline(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const s = el ? getComputedStyle(el) : null;
    return { tag: el?.tagName ?? '', cls: el?.className ?? '', style: s?.outlineStyle ?? '', width: s?.outlineWidth ?? '' };
  });
}

test('预览里 Tab 到链接、可横向滚动的宽表格:有焦点环(outline 非 none)', async ({ window, workspaceRoot }) => {
  const cells = Array.from({ length: 12 }, (_, i) => `column ${i} with quite long header text`);
  const table = [`| ${cells.join(' | ')} |`, `| ${cells.map(() => '---').join(' | ')} |`, `| ${cells.join(' | ')} |`].join('\n');
  await openPreview(window, workspaceRoot, 'focus.md', `# Title\n\nSee [the link](https://example.com/x) here.\n\n${table}\n`);
  await window.locator(`main ${PM}`).focus();
  await window.keyboard.press('Tab');
  await expect.poll(() => focusedOutline(window)).toMatchObject({ tag: 'A', style: 'solid', width: '1px' });
  await window.keyboard.press('Tab');
  await expect.poll(() => focusedOutline(window)).toMatchObject({ cls: expect.stringContaining('table-wrapper'), style: 'solid' });
});

test('主窗口预览里点代码块「复制」:剪贴板为代码内容', async ({ electronApp, window, workspaceRoot }) => {
  await openPreview(window, workspaceRoot, 'code.md', 'intro\n\n```js\nlet a = 1;\nlet b = 2;\n```\n');
  await writeClipboard(electronApp, 'sentinel');
  await window.locator('main .milkdown-code-block .copy-button').click();
  await expect.poll(() => readClipboard(electronApp)).toBe('let a = 1;\nlet b = 2;');
});

test('popout 子窗里点代码块「复制」:剪贴板为代码内容', async ({ electronApp, window, workspaceRoot }) => {
  test.setTimeout(90_000);
  await waitForAppReady(window);
  await waitForTestHooks(window);
  await openPreview(window, workspaceRoot, 'pop.md', 'intro\n\n```py\nprint(3)\n```\n');
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorGroupToNewWindow'));
  await expect.poll(() => electronApp.windows().length, { timeout: 15_000 }).toBe(2);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await child.bringToFront();
  await expect(child.locator(PM)).toBeVisible({ timeout: 10_000 });
  await writeClipboard(electronApp, 'sentinel');
  await child.locator('.milkdown-code-block .copy-button').click();
  await expect.poll(() => readClipboard(electronApp)).toBe('print(3)');
});

test('预览选中段落 ⌘C:纯文本为渲染文字(无 ** 与链接地址);编辑模式仍为 Markdown 源码', async ({ electronApp, window, workspaceRoot }) => {
  await openPreview(window, workspaceRoot, 'copy.md', '# Title\n\n**Bold** and [link](https://x.example/p) here\n');
  const para = window.locator(`main ${PM} p`, { hasText: 'Bold and link here' });
  await writeClipboard(electronApp, 'sentinel');
  await para.click({ clickCount: 3 });
  await window.keyboard.press('Meta+KeyC');
  await expect.poll(() => readClipboard(electronApp)).toBe('Bold and link here');

  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const editPara = window.locator(`main ${PM}[contenteditable="true"] p`, { hasText: 'Bold and link here' });
  await expect(editPara).toBeVisible({ timeout: 10_000 });
  await writeClipboard(electronApp, 'sentinel');
  await editPara.click({ clickCount: 3 });
  await window.keyboard.press('Meta+KeyC');
  await expect.poll(() => readClipboard(electronApp)).toContain('**Bold**');
  expect(await readClipboard(electronApp)).toContain('(https://x.example/p)');
});

test('文件开头切换 预览 / 编辑 / 源码 多次:每次都停在文档顶(scrollTop 0)', async ({ window, workspaceRoot }) => {
  const doc = Array.from({ length: 80 }, (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1} body text.\n`).join('\n');
  writeFileSync(path.join(workspaceRoot, 'top.md'), doc);
  await openWorkspaceFile(window, ['top.md']);
  await expect(window.locator('main .cm-content')).toContainText('Section 1', { timeout: 10_000 });
  const milkdownTop = () =>
    window.evaluate(() => document.querySelector<HTMLElement>('main .h-full.w-full.overflow-auto:has(.ProseMirror)')?.scrollTop ?? -1);
  const sourceTop = () => window.evaluate(() => document.querySelector<HTMLElement>('main .cm-scroller')?.scrollTop ?? -1);
  for (let round = 0; round < 2; round++) {
    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await expect(window.locator(`main ${PM}[contenteditable="false"]`)).toBeVisible({ timeout: 10_000 });
    await expect.poll(milkdownTop).toBe(0);
    await editorModeButton(window, EDITOR_MODE_EDIT).click();
    await expect(window.locator(`main ${PM}[contenteditable="true"]`)).toBeVisible({ timeout: 10_000 });
    await expect.poll(milkdownTop).toBe(0);
    await editorModeButton(window, EDITOR_MODE_SOURCE).click();
    await expect(window.locator('main .cm-content')).toBeVisible({ timeout: 10_000 });
    await expect.poll(sourceTop).toBe(0);
  }
});
