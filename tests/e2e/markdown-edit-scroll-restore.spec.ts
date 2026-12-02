// Markdown 编辑模式的滚动位置:切 tab 再切回 / 重启后保持保存时的视口,不被聚焦拉回光标处
// (VSCode:恢复编辑器视图状态 = 恢复视口,聚焦不滚到光标)。BDD: src/__tests__/focus-keeps-scroll/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { EDITOR_MODE_EDIT, EDITOR_MODE_PREVIEW, editorModeButton, editorTab, openWorkspaceFile } from './helpers/editor';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const README = Array.from({ length: 120 }, (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1} body text.\n`).join('\n');
const SCROLLER = '.milkdown >> xpath=ancestor::div[contains(@class,"overflow-auto")][1]';
const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];

async function launch(ud: string): Promise<Page> {
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return win;
}

const scrollTop = (win: Page) => win.locator(SCROLLER).evaluate((el) => el.scrollTop);

/** 打开 README.md(编辑模式),光标放到开头,把正文滚到中段;返回滚动值。 */
async function openAndScroll(win: Page): Promise<number> {
  await openWorkspaceFile(win, ['README.md']);
  await editorModeButton(win, EDITOR_MODE_EDIT).click();
  await expect(editorModeButton(win, EDITOR_MODE_EDIT)).toHaveAttribute('aria-checked', 'true');
  const pm = win.locator('.milkdown .ProseMirror');
  await expect(pm).toBeVisible({ timeout: 10_000 });
  await pm.getByText('Section 1', { exact: true }).click();
  await win.locator(SCROLLER).evaluate((el) => {
    el.scrollTop = 1500;
  });
  await expect.poll(() => scrollTop(win)).toBe(1500);
  await win.waitForTimeout(300); // 滚动事件落入缓存
  return 1500;
}

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
});

test('编辑模式:滚到中段 → 切到别的编辑器 tab 再切回 → 滚动位置保持', async () => {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui42m-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui42m-ws-'));
  try {
    writeFileSync(path.join(ws, 'README.md'), README);
    writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
    seedExplorerJson(ud, { root: ws });
    const win = await launch(ud);
    const top = await openAndScroll(win);
    await openWorkspaceFile(win, ['a.ts']);
    await expect(win.locator('.cm-content')).toBeVisible();
    await editorTab(win, 'README.md').click();
    await expect(win.locator('.milkdown .ProseMirror')).toBeFocused();
    await win.waitForTimeout(500);
    expect(await scrollTop(win)).toBe(top);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});

test('预览模式:滚到中段 → 切到别的编辑器 tab 再切回 → 滚动位置保持', async () => {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui42m-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui42m-ws-'));
  try {
    writeFileSync(path.join(ws, 'README.md'), README);
    writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
    seedExplorerJson(ud, { root: ws });
    const win = await launch(ud);
    await openWorkspaceFile(win, ['README.md']);
    await editorModeButton(win, EDITOR_MODE_PREVIEW).click();
    await expect(editorModeButton(win, EDITOR_MODE_PREVIEW)).toHaveAttribute('aria-checked', 'true');
    await expect(win.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });
    await win.locator(SCROLLER).evaluate((el) => {
      el.scrollTop = 1500;
    });
    await expect.poll(() => scrollTop(win)).toBe(1500);
    await win.waitForTimeout(300);
    await openWorkspaceFile(win, ['a.ts']);
    await expect(win.locator('.cm-content')).toBeVisible();
    await editorTab(win, 'README.md').click();
    await expect(win.locator('.milkdown .ProseMirror')).toBeVisible({ timeout: 10_000 });
    await win.waitForTimeout(500);
    expect(await scrollTop(win)).toBe(1500);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});

// 每节一张本地图片(经 IPC 异步读入,重挂那一刻尚无高度):切回后按源码行锚点守住,图片加载完仍在原来那一节
// (VSCode Markdown 预览按源码行恢复、等图片加载完再对齐)。BDD: src/__tests__/editor-view-state/
const IMAGE_SECTIONS = 40;
const IMAGE_DOC = Array.from(
  { length: IMAGE_SECTIONS },
  (_, i) => `## Section ${i + 1}\n\nmarker-${i + 1} text\n\n![pic ${i + 1}](img/p${i + 1}.png)\n`,
).join('\n');

/** w×h 纯色不透明 RGB PNG。 */
function solidPng(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(h * (1 + w * 3), 0x80);
  for (let y = 0; y < h; y++) raw[y * (1 + w * 3)] = 0; // filter byte
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 「marker-N text」段落顶边相对滚动容器顶边的 y(找不到 → null)。 */
const markerY = (win: Page, n: number) =>
  win.locator(SCROLLER).evaluate((sc, n) => {
    const p = Array.from(sc.querySelectorAll('.ProseMirror p')).find((el) => el.textContent === `marker-${n} text`);
    return p ? p.getBoundingClientRect().top - sc.getBoundingClientRect().top : null;
  }, n);

for (const mode of ['edit', 'preview'] as const) {
  test(`${mode === 'edit' ? '编辑' : '预览'}模式:含本地图片,滚到第 25 节 → 切 tab 再切回 → 图片加载后仍在第 25 节`, async () => {
    const ud = mkdtempSync(path.join(tmpdir(), 'ui42m-ud-'));
    const ws = mkdtempSync(path.join(tmpdir(), 'ui42m-ws-'));
    try {
      writeFileSync(path.join(ws, 'README.md'), IMAGE_DOC);
      mkdirSync(path.join(ws, 'img'));
      const png = solidPng(600, 300);
      for (let i = 1; i <= IMAGE_SECTIONS; i++) writeFileSync(path.join(ws, 'img', `p${i}.png`), png);
      writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
      seedExplorerJson(ud, { root: ws });
      const win = await launch(ud);
      await openWorkspaceFile(win, ['README.md']);
      const modeName = mode === 'edit' ? EDITOR_MODE_EDIT : EDITOR_MODE_PREVIEW;
      await editorModeButton(win, modeName).click();
      await expect(editorModeButton(win, modeName)).toHaveAttribute('aria-checked', 'true');
      // 只数文档里的图片(ProseMirror 另在行尾插 img.ProseMirror-separator 占位)
      const imgs = win.locator('.milkdown .ProseMirror img[alt^="pic "]');
      await expect(imgs).toHaveCount(IMAGE_SECTIONS, { timeout: 15_000 });
      await expect
        .poll(() => imgs.evaluateAll((els) => els.every((e) => (e as HTMLImageElement).complete && e.getBoundingClientRect().height > 0)))
        .toBe(true);
      // 第 25 节的「marker-25」段落贴到视口顶
      await win.locator(SCROLLER).evaluate((sc) => {
        const p = Array.from(sc.querySelectorAll('.ProseMirror p')).find((el) => el.textContent === 'marker-25 text')!;
        sc.scrollTop += p.getBoundingClientRect().top - sc.getBoundingClientRect().top;
      });
      await expect.poll(async () => Math.abs((await markerY(win, 25)) ?? 999)).toBeLessThanOrEqual(1);
      await win.waitForTimeout(300); // 滚动事件落入缓存

      await openWorkspaceFile(win, ['a.ts']);
      await expect(win.locator('.cm-content')).toBeVisible();
      await editorTab(win, 'README.md').click();
      await expect(imgs).toHaveCount(IMAGE_SECTIONS, { timeout: 15_000 });
      await expect
        .poll(() => imgs.evaluateAll((els) => els.every((e) => (e as HTMLImageElement).complete && e.getBoundingClientRect().height > 0)))
        .toBe(true);
      await expect.poll(async () => Math.abs((await markerY(win, 25)) ?? 999)).toBeLessThanOrEqual(2);
      await win.waitForTimeout(1500);
      expect(Math.abs((await markerY(win, 25)) ?? 999)).toBeLessThanOrEqual(2);
    } finally {
      rmSync(ws, { recursive: true, force: true });
      rmSync(ud, { recursive: true, force: true });
    }
  });
}

test('编辑模式:滚到中段后重启 → 恢复滚动位置且焦点在编辑区,缓存不被改写', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui42m-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui42m-ws-'));
  try {
    writeFileSync(path.join(ws, 'README.md'), README);
    seedExplorerJson(ud, { root: ws });
    const win1 = await launch(ud);
    const top = await openAndScroll(win1);
    await closeDiscardingUnsaved(apps.pop()!);

    const win2 = await launch(ud);
    await expect(win2.locator('.milkdown .ProseMirror')).toBeFocused({ timeout: 15_000 });
    await win2.waitForTimeout(800);
    expect(await scrollTop(win2)).toBe(top);
    await closeDiscardingUnsaved(apps.pop()!);

    // 再重启一次:上一轮恢复后未被聚焦改写的值仍是 top
    const win3 = await launch(ud);
    await expect(win3.locator('.milkdown .ProseMirror')).toBeFocused({ timeout: 15_000 });
    await win3.waitForTimeout(800);
    expect(await scrollTop(win3)).toBe(top);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});
