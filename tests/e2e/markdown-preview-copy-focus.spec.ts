// Markdown 预览:Tab 到链接 / 宽表格有焦点环;代码块「复制」在主窗口与 popout 子窗都写入剪贴板;预览选中复制得到渲染文字
//(编辑模式仍为 Markdown);文件开头切换编辑 / 源码 / 预览后停在文档顶(第二百轮 B 组)。预览复制保留行内公式;⌘A 只选预览文档,
// 复制为整篇渲染文字(列表每项一行、表格 TSV)(第二百零一轮 A1);焦点在代码块工具按钮时 ⌘A 同样只选预览(第二百零三轮 A1)。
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
/** 编辑器模式切换按钮文字(三语;不应出现在预览全选的选区里)。 */
const EDITOR_MODE_SOURCE_TEXT = /源码|Source|소스|미리보기|预览|Preview/;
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

test('预览三击含行内公式的段落 ⌘C:纯文本含公式源文字 $…$(不丢原子节点)', async ({ electronApp, window, workspaceRoot }) => {
  await openPreview(window, workspaceRoot, 'math.md', '# Title\n\nEnergy $E=mc^2$ here\n');
  const para = window.locator(`main ${PM} p`, { hasText: 'Energy' });
  await expect(para.locator('.katex')).toBeVisible({ timeout: 10_000 });
  const sentinel = `sentinel-${Math.random()}`;
  await writeClipboard(electronApp, sentinel);
  await para.click({ clickCount: 3, position: { x: 2, y: 4 } });
  await window.keyboard.press('Meta+KeyC');
  await expect.poll(() => readClipboard(electronApp)).not.toBe(sentinel);
  expect(await readClipboard(electronApp)).toBe('Energy $E=mc^2$ here');
});

test('预览里 ⌘A ⌘C:只选中预览文档(不含 编辑 / 源码 / 预览 等界面文字),纯文本为整篇渲染文字', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await openPreview(window, workspaceRoot, 'all.md', '# Title\n\n- one\n- two\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n');
  await window.locator(`main ${PM}`).focus();
  await window.keyboard.press('Meta+KeyA');
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString() ?? '')).toContain('two');
  expect(await window.evaluate(() => document.getSelection()?.toString() ?? '')).not.toMatch(EDITOR_MODE_SOURCE_TEXT);
  const sentinel = `sentinel-${Math.random()}`;
  await writeClipboard(electronApp, sentinel);
  await window.keyboard.press('Meta+KeyC');
  await expect.poll(() => readClipboard(electronApp)).not.toBe(sentinel);
  expect(await readClipboard(electronApp)).toBe('Title\n\none\ntwo\n\na\tb\n1\t2');
});

test('预览里 Tab 到代码块「复制」按钮后 ⌘A ⌘C:同样只选中预览文档(不含界面文字),纯文本为整篇渲染文字', async ({
  electronApp,
  window,
  workspaceRoot,
}) => {
  await openPreview(window, workspaceRoot, 'btn.md', '```js\nlet a = 1;\n```\n\nintro\n');
  await expect(window.locator('main .milkdown-code-block .copy-button')).toHaveCount(1, { timeout: 10_000 });
  await window.locator(`main ${PM}`).focus();
  const onCopyButton = () => window.evaluate(() => !!document.activeElement?.closest('.milkdown-code-block .copy-button'));
  for (let i = 0; i < 10 && !(await onCopyButton()); i++) await window.keyboard.press('Tab');
  expect(await onCopyButton()).toBe(true);
  await window.keyboard.press('Meta+KeyA');
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString() ?? '')).toContain('intro');
  expect(await window.evaluate(() => document.getSelection()?.toString() ?? '')).not.toMatch(EDITOR_MODE_SOURCE_TEXT);
  const sentinel = `sentinel-${Math.random()}`;
  await writeClipboard(electronApp, sentinel);
  await window.keyboard.press('Meta+KeyC');
  await expect.poll(() => readClipboard(electronApp)).not.toBe(sentinel);
  expect(await readClipboard(electronApp)).toBe('let a = 1;\n\nintro');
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
