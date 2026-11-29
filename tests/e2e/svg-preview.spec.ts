// SVG 图片预览与源文本切换(见 src/__tests__/svg-preview/README.md)。
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { editorTab, openWorkspaceFile } from './helpers/editor';
import { COMMAND_LIST, commandPaletteInput, openCommandPalette } from './helpers/palette';

const AS_TEXT = /^(以源文本重新打开|Reopen as Source Text|소스 텍스트로 다시 열기)$/;
const AS_PREVIEW = /^(以图片预览重新打开|Reopen as Image Preview|이미지 미리 보기로 다시 열기)$/;
const REOPEN_ANY = /(以源文本重新打开|Reopen as Source Text|소스 텍스트로 다시 열기|以图片预览重新打开|Reopen as Image Preview|이미지 미리 보기로 다시 열기)/;
const VIEWER = /^(logo\.svg，图片预览|logo\.svg, Image Preview|logo\.svg, 이미지 미리 보기)$/;

/** 64×48 的 svg:带脚本 / 事件属性 / 外部图片 / foreignObject 探针(都指向本地计数服务器)。 */
function probeSvg(port: number, width = 64): string {
  const base = `http://127.0.0.1:${port}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="48">`,
    `  <rect width="${width}" height="48" fill="#3366cc"/>`,
    `  <script>window.top.__svgProbe = 1; fetch('${base}/script');</script>`,
    `  <rect width="1" height="1" onload="window.top.__svgProbe = 2"/>`,
    `  <image href="${base}/image.png" width="8" height="8"/>`,
    `  <foreignObject width="8" height="8"><div xmlns="http://www.w3.org/1999/xhtml"><img src="${base}/fo.png"/></div></foreignObject>`,
    '</svg>',
    '',
  ].join('\n');
}

async function startCounter(): Promise<{ server: Server; port: number; hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url ?? '');
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as AddressInfo).port, hits };
}

const viewerOf = (window: Page): Locator => window.getByRole('img', { name: VIEWER });
const cmContent = (window: Page): Locator => window.locator('main .cm-content');

async function cmText(window: Page): Promise<string> {
  return cmContent(window).evaluate((el) => {
    const view = (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view;
    return view.state.doc.toString();
  });
}

test('打开 svg 默认是图片预览(尺寸信息);svg 里的脚本 / 事件属性不执行,外部资源不加载', async ({ window, workspaceRoot }) => {
  const counter = await startCounter();
  try {
    writeFileSync(path.join(workspaceRoot, 'logo.svg'), probeSvg(counter.port));
    await openWorkspaceFile(window, ['logo.svg']);
    const viewer = viewerOf(window);
    await expect(viewer).toBeVisible({ timeout: 10_000 });
    const img = viewer.locator('img');
    await expect(img).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(64);
    await expect(window.getByText(/64x48 · /)).toBeVisible();
    await expect(window.locator('main .cm-content')).toHaveCount(0);
    // 给脚本 / 外部请求留出时间,再确认都没发生
    await window.waitForTimeout(500);
    expect(await window.evaluate(() => (window as { __svgProbe?: number }).__svgProbe)).toBeUndefined();
    expect(counter.hits).toEqual([]);
    await window.screenshot({ path: test.info().outputPath('svg-preview.png') });
  } finally {
    counter.server.close();
  }
});

test('标题栏按钮 / 命令面板 / tab 右键在源文本与预览间切换;未保存时预览显示磁盘内容,保存后更新', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'logo.svg');
  writeFileSync(file, probeSvg(9));
  await openWorkspaceFile(window, ['logo.svg']);
  await expect(viewerOf(window)).toBeVisible({ timeout: 10_000 });

  // 标题栏按钮 → 源文本(焦点进入编辑器)
  await window.getByRole('button', { name: AS_TEXT }).click();
  await expect(cmContent(window)).toBeVisible({ timeout: 10_000 });
  await expect(viewerOf(window)).toHaveCount(0);
  await expect.poll(() => cmText(window)).toBe(probeSvg(9));
  await expect(cmContent(window)).toBeFocused();

  // 改宽度(未保存)→ 切回预览:仍是磁盘内容 64x48,tab 脏
  await cmContent(window).evaluate((el) => {
    const view = (el as unknown as {
      cmTile: { root: { view: { state: { doc: { toString(): string } }; dispatch(spec: unknown): void } } };
    }).cmTile.root.view;
    const at = view.state.doc.toString().indexOf('64');
    view.dispatch({ selection: { anchor: at, head: at + 2 } });
  });
  await window.keyboard.type('32');
  await openCommandPalette(window);
  await commandPaletteInput(window).fill('Reopen as Image Preview');
  const option = window
    .getByRole('listbox', { name: COMMAND_LIST })
    .getByRole('option')
    .filter({ hasText: /(以图片预览重新打开|Reopen as Image Preview|이미지 미리 보기로 다시 열기)/ });
  await expect(option).toHaveCount(1);
  await option.click();
  await expect(viewerOf(window)).toBeVisible({ timeout: 10_000 });
  await expect(window.getByText(/64x48 · /)).toBeVisible();

  // tab 右键 → 源文本,内容(含未保存修改)还在;保存后切回预览显示新尺寸
  await editorTab(window, 'logo.svg').click({ button: 'right' });
  await window.getByRole('menuitem', { name: AS_TEXT }).click();
  await expect.poll(() => cmText(window)).toContain('width="32"');
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('width="32"');
  await window.getByRole('button', { name: AS_PREVIEW }).click();
  await expect(window.getByText(/32x48 · /)).toBeVisible({ timeout: 10_000 });
});

test('预览时外部修改 svg → 重新读图', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'logo.svg');
  writeFileSync(file, probeSvg(9));
  await openWorkspaceFile(window, ['logo.svg']);
  await expect(window.getByText(/64x48 · /)).toBeVisible({ timeout: 10_000 });
  writeFileSync(file, probeSvg(9, 40));
  await expect(window.getByText(/40x48 · /)).toBeVisible({ timeout: 10_000 });
});

// 第七十八轮审计:视图按「组 + tab」记(VSCode reopenWith 只替换当前组);拆分继承原组当前视图。
test('拆分后两组各自切换源文本 / 预览', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'logo.svg'), probeSvg(9));
  await openWorkspaceFile(window, ['logo.svg']);
  await expect(viewerOf(window)).toBeVisible({ timeout: 10_000 });
  await viewerOf(window).click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  const groups = window.locator('[data-editor-panel-root]');
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  const [left, right] = [groups.nth(0), groups.nth(1)];
  await expect(left.getByRole('img', { name: VIEWER })).toBeVisible();
  await expect(right.getByRole('img', { name: VIEWER })).toBeVisible();
  // 右组切到源文本:左组仍是预览
  await right.getByRole('button', { name: AS_TEXT }).click();
  await expect(right.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  await expect(right.getByRole('img', { name: VIEWER })).toHaveCount(0);
  await expect(left.getByRole('img', { name: VIEWER })).toBeVisible();
  await expect(left.locator('.cm-content')).toHaveCount(0);
  // 源文本组再拆分 → 新组也是源文本
  await right.locator('.cm-content').click();
  await window.keyboard.press('ControlOrMeta+Backslash');
  await expect(groups).toHaveCount(3, { timeout: 10_000 });
  await expect(groups.nth(2).locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  // 左组切到源文本、中组切回预览:各自独立
  await left.getByRole('button', { name: AS_TEXT }).click();
  await groups.nth(1).getByRole('button', { name: AS_PREVIEW }).click();
  await expect(left.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  await expect(groups.nth(1).getByRole('img', { name: VIEWER })).toBeVisible({ timeout: 10_000 });
  await expect(groups.nth(2).locator('.cm-content')).toBeVisible();
  await window.screenshot({ path: test.info().outputPath('svg-split.png') });
});

test('有未保存修改时外部修改 svg → 预览刷新,修改保留', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'logo.svg');
  writeFileSync(file, probeSvg(9));
  await openWorkspaceFile(window, ['logo.svg']);
  await expect(window.getByText(/64x48 · /)).toBeVisible({ timeout: 10_000 });
  await window.getByRole('button', { name: AS_TEXT }).click();
  await expect(cmContent(window)).toBeFocused({ timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('<!-- unsaved -->');
  await window.getByRole('button', { name: AS_PREVIEW }).click();
  await expect(window.getByText(/64x48 · /)).toBeVisible({ timeout: 10_000 });
  writeFileSync(file, probeSvg(9, 40));
  await expect(window.getByText(/40x48 · /)).toBeVisible({ timeout: 10_000 });
  await window.getByRole('button', { name: AS_TEXT }).click();
  await expect.poll(() => cmText(window)).toContain('<!-- unsaved -->');
  await expect.poll(() => cmText(window)).toContain('width="64"');
});

test('命令面板只在活动编辑器是 svg 预览 / svg 源文本时列出对应的「重新打开」命令', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'logo.svg'), probeSvg(9));
  writeFileSync(path.join(workspaceRoot, 'a.txt'), 'plain\n');
  const reopenOptions = async (): Promise<string[]> => {
    await openCommandPalette(window);
    await commandPaletteInput(window).fill('Reopen as');
    const list = window.getByRole('listbox', { name: COMMAND_LIST });
    // 等列表按查询过滤完(有 / 无结果都可能)
    await window.waitForTimeout(300);
    const texts = await list
      .getByRole('option')
      .allTextContents()
      .catch(() => [] as string[]);
    await window.keyboard.press('Escape');
    return texts.filter((x) => REOPEN_ANY.test(x));
  };
  await openWorkspaceFile(window, ['a.txt']);
  expect(await reopenOptions()).toEqual([]);
  await openWorkspaceFile(window, ['logo.svg']);
  await expect(viewerOf(window)).toBeVisible({ timeout: 10_000 });
  const asPreview = await reopenOptions();
  expect(asPreview).toHaveLength(1);
  expect(asPreview[0]).toMatch(/(以源文本重新打开|Reopen as Source Text|소스 텍스트로 다시 열기)/);
  await window.getByRole('button', { name: AS_TEXT }).click();
  await expect(cmContent(window)).toBeVisible({ timeout: 10_000 });
  const asText = await reopenOptions();
  expect(asText).toHaveLength(1);
  expect(asText[0]).toMatch(/(以图片预览重新打开|Reopen as Image Preview|이미지 미리 보기로 다시 열기)/);
});
