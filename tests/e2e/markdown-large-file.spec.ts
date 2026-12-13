// 较大 Markdown(超过 10 万字符)在编辑 / 预览模式下以源码模式打开并给一行提示;窗口级模式不变;手动切到预览时先显示
// 「正在渲染」再按预览渲染。BDD: src/__tests__/markdown-large-file/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import {
  EDITOR_MODE_EDIT,
  EDITOR_MODE_PREVIEW,
  EDITOR_MODE_SOURCE,
  editorModeButton,
  editorTab,
  openWorkspaceFile,
} from './helpers/editor';

const LARGE_BANNER = /(文件较大|This file is large|파일이 커서)/;
const RENDERING = /(正在渲染较大的文件|Rendering a large file|큰 파일을 렌더링하는 중)/;

test('编辑模式下打开较大 Markdown → 源码 + 提示;小文件仍是编辑;手动切预览 → 正在渲染 → 只读预览', async ({
  window,
  workspaceRoot,
}) => {
  test.setTimeout(90_000);
  const parts = ['# Big doc', ''];
  for (let i = 0; i < 2500; i++) parts.push(`Paragraph ${i} with **bold** and \`code\` filler text here.`, '');
  writeFileSync(path.join(workspaceRoot, 'big.md'), parts.join('\n'));

  await openWorkspaceFile(window, ['README.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator('main .milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });

  await openWorkspaceFile(window, ['big.md']);
  await expect(window.locator('main .cm-content')).toBeVisible({ timeout: 10_000 });
  await expect(window.locator('main .milkdown')).toHaveCount(0);
  await expect(window.locator('main').getByText(LARGE_BANNER)).toBeVisible();
  await expect(editorModeButton(window, EDITOR_MODE_SOURCE)).toHaveAttribute('aria-checked', 'true');

  // 窗口级模式未被改写:小文件仍按编辑模式打开
  await editorTab(window, /^README\.md/).click();
  await expect(window.locator('main .milkdown .ProseMirror')).toHaveAttribute('contenteditable', 'true', { timeout: 10_000 });
  await expect(window.locator('main').getByText(LARGE_BANNER)).toHaveCount(0);

  await editorTab(window, /^big\.md/).click();
  await expect(window.locator('main .cm-content')).toBeVisible({ timeout: 10_000 });
  // 「正在渲染」只在点击后到 Milkdown 同步长渲染结束之间存在,渲染占住界面线程 → Playwright 轮询要到渲染结束才执行,
  // 直接 toBeVisible 必然错过。点击前在页面里装 MutationObserver,记录提示出现过。
  // 同时记录读屏播报:提示条只静态显示,「正在渲染」经常驻播报区(body 下的 [data-live-announcer])播一次。
  await window.evaluate((source) => {
    const re = new RegExp(source);
    const w = window as unknown as { __sawRenderingLarge?: boolean; __announcedRenderingLarge?: boolean };
    w.__sawRenderingLarge = false;
    w.__announcedRenderingLarge = false;
    const main = document.querySelector('main')!;
    const mo = new MutationObserver(() => {
      for (const el of main.querySelectorAll('[data-milkdown-large-rendering]')) {
        if (re.test(el.textContent ?? '')) w.__sawRenderingLarge = true;
      }
      for (const el of document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')) {
        if (re.test(el.textContent ?? '')) w.__announcedRenderingLarge = true;
      }
      if (w.__sawRenderingLarge && w.__announcedRenderingLarge) mo.disconnect();
    });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true });
  }, RENDERING.source);
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  const pm = window.locator('main .milkdown .ProseMirror');
  await expect(pm).toHaveAttribute('contenteditable', 'false', { timeout: 30_000 });
  await expect(pm.locator('h1')).toHaveText('Big doc');
  expect(
    await window.evaluate(() => (window as unknown as { __sawRenderingLarge?: boolean }).__sawRenderingLarge),
  ).toBe(true);
  expect(
    await window.evaluate(() => (window as unknown as { __announcedRenderingLarge?: boolean }).__announcedRenderingLarge),
  ).toBe(true);
  await expect(window.locator('main').getByText(RENDERING)).toHaveCount(0, { timeout: 10_000 });
  await expect(window.locator('main').getByText(LARGE_BANNER)).toHaveCount(0);
});

test('同时不安全的较大 Markdown 经「仍然切换」进编辑:「正在渲染」播报早于 ProseMirror 出现', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  const parts = ['---', 'id: demo', '---', '# Big doc', ''];
  for (let i = 0; i < 2500; i++) parts.push(`Paragraph ${i} with **bold** and \`code\` filler text here.`, '');
  writeFileSync(path.join(workspaceRoot, 'unsafe-big.md'), parts.join('\n'));

  await openWorkspaceFile(window, ['unsafe-big.md']);
  await expect(window.locator('main .cm-content')).toBeVisible({ timeout: 10_000 });
  // 记录播报节点插入与 ProseMirror 出现的先后(渲染是同步长任务,Playwright 轮询看不到中间状态)
  await window.evaluate((source) => {
    const re = new RegExp(source);
    const w = window as unknown as { __order?: string[] };
    w.__order = [];
    const mo = new MutationObserver(() => {
      const order = w.__order!;
      if (!order.includes('announce')) {
        for (const el of document.querySelectorAll('[data-live-announcer] [aria-live="polite"] > *')) {
          if (re.test(el.textContent ?? '')) order.push('announce');
        }
      }
      if (!order.includes('pm') && document.querySelector('main .milkdown .ProseMirror')) order.push('pm');
      if (order.length === 2) mo.disconnect();
    });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true });
  }, RENDERING.source);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await window.getByRole('dialog').getByRole('button', { name: /(仍然切换|Switch anyway|그래도 전환)/ }).click();
  await expect(window.locator('main .milkdown .ProseMirror')).toHaveAttribute('contenteditable', 'true', { timeout: 30_000 });
  await expect.poll(() => window.evaluate(() => (window as unknown as { __order?: string[] }).__order)).toEqual(['announce', 'pm']);
});
