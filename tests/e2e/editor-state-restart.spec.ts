// 编辑器状态跨重启 / 切 tab 保持(VSCode:编辑器视图状态、Markdown 预览、图片预览缩放随会话恢复)。
// BDD: src/__tests__/editor-state-restart/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { EDITOR_MODE_PREVIEW, editorModeButton, editorTab, openWorkspaceFile } from './helpers/editor';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { QUICK_OPEN_SEARCH } from './helpers/palette';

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

const LINES = 300;
const LONG = Array.from({ length: LINES }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n') + '\n';
const IMAGE_VIEWER = '[data-image-viewer]';

async function launch(ud: string): Promise<Page> {
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return win;
}
const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];

/** 图片视图右下角的比例文字(例:「64x48 · 1.2KB · 150%」)。 */
const zoomText = (win: Page) => win.locator(IMAGE_VIEWER).locator('xpath=following-sibling::div').first();

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
});

test('图片缩放:放大后切到别的 tab 再切回 → 比例保留', async () => {
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    writeFileSync(path.join(ws, 'pic.png'), solidPng(64, 48));
    writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
    seedExplorerJson(ud, { root: ws });
    const win = await launch(ud);
    await openWorkspaceFile(win, ['pic.png']);
    const viewer = win.locator(IMAGE_VIEWER);
    await expect(win.locator(`${IMAGE_VIEWER} img`)).toBeVisible({ timeout: 10_000 });
    await viewer.focus();
    await win.keyboard.press('+'); // 100%(小图适应 = 原始尺寸)→ 150%
    await expect(zoomText(win)).toContainText('150%');

    await openWorkspaceFile(win, ['a.ts']);
    await expect(win.locator('.cm-content')).toBeVisible();
    await editorTab(win, 'pic.png').click();
    await expect(win.locator(`${IMAGE_VIEWER} img`)).toBeVisible({ timeout: 10_000 });
    await expect(zoomText(win)).toContainText('150%');
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});

/** 等几帧(让 CodeMirror 应用初始滚动)后读活动编辑器的 scrollTop 与视口顶部第一行(行顶相对视口顶的偏移)。 */
async function codeScrollOf(win: Page): Promise<{ top: number; line: string; lineOffset: number }> {
  return win.locator('.cm-scroller').evaluate(async (el) => {
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
    const box = el.getBoundingClientRect();
    const first = [...el.querySelectorAll('.cm-line')].find((l) => l.getBoundingClientRect().bottom > box.top);
    return {
      top: el.scrollTop,
      line: first?.textContent ?? '',
      lineOffset: first ? first.getBoundingClientRect().top - box.top : NaN,
    };
  });
}

test('重启:未滚动的文件 scrollTop 仍为 0;滚到中间(行内带偏移)的文件首行与偏移不变', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    writeFileSync(path.join(ws, 'long.ts'), LONG);
    writeFileSync(path.join(ws, 'notes.md'), Array.from({ length: 120 }, (_, i) => `para ${i + 1}`).join('\n\n') + '\n');
    seedExplorerJson(ud, { root: ws });

    const win1 = await launch(ud);
    // Markdown(默认源码模式)只打开、不滚动
    await openWorkspaceFile(win1, ['notes.md']);
    await expect(win1.locator('.cm-content')).toBeVisible();
    expect((await codeScrollOf(win1)).top).toBe(0);
    // 长文件滚到中间、视口顶不在行边界上
    await openWorkspaceFile(win1, ['long.ts']);
    await expect(win1.locator('.cm-content')).toBeVisible();
    await win1.locator('.cm-scroller').evaluate((el) => {
      el.scrollTop = 777;
    });
    const before = await codeScrollOf(win1);
    expect(before.top).toBeGreaterThan(700);
    await closeDiscardingUnsaved(apps.pop()!);

    const win2 = await launch(ud);
    await expect(win2.locator('header').first()).toContainText('long.ts', { timeout: 15_000 });
    await expect(win2.locator('.cm-line', { hasText: before.line })).toBeVisible({ timeout: 10_000 });
    // 比视觉位置(原首行的行顶到视口顶的偏移);scrollTop 本身不比:视口上方未渲染的行按估算高度占位,两次会话可差几像素
    const offset = await win2.locator('.cm-scroller').evaluate(async (el, text) => {
      for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
      const line = [...el.querySelectorAll('.cm-line')].find((l) => l.textContent === text);
      return line ? line.getBoundingClientRect().top - el.getBoundingClientRect().top : NaN;
    }, before.line);
    expect(Math.abs(offset - before.lineOffset)).toBeLessThanOrEqual(1);

    await editorTab(win2, 'notes.md').click();
    await expect(win2.locator('.cm-line', { hasText: /^para 1$/ })).toBeVisible({ timeout: 10_000 });
    expect((await codeScrollOf(win2)).top).toBe(0);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});

test('重启:光标与滚动位置、Markdown 预览模式、图片缩放都恢复', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    writeFileSync(path.join(ws, 'long.ts'), LONG);
    writeFileSync(path.join(ws, 'README.md'), '# Title\n\nbody\n');
    writeFileSync(path.join(ws, 'pic.png'), solidPng(64, 48));
    seedExplorerJson(ud, { root: ws });

    const win1 = await launch(ud);
    // Markdown → 预览(非默认模式)
    await openWorkspaceFile(win1, ['README.md']);
    await editorModeButton(win1, EDITOR_MODE_PREVIEW).click();
    await expect(editorModeButton(win1, EDITOR_MODE_PREVIEW)).toHaveAttribute('aria-checked', 'true');
    // 图片放大一档
    await openWorkspaceFile(win1, ['pic.png']);
    await expect(win1.locator(`${IMAGE_VIEWER} img`)).toBeVisible({ timeout: 10_000 });
    await win1.locator(IMAGE_VIEWER).focus();
    await win1.keyboard.press('+');
    await expect(zoomText(win1)).toContainText('150%');
    // 长文件:光标到末尾(视图随之滚到底部),作为活动 tab 退出
    await openWorkspaceFile(win1, ['long.ts']);
    const cm1 = win1.locator('.cm-content');
    await cm1.click();
    await win1.keyboard.press('ControlOrMeta+End');
    await expect(win1.locator('.cm-line', { hasText: `line${LINES} =` })).toBeVisible();
    await closeDiscardingUnsaved(apps.pop()!);

    const win2 = await launch(ud);
    await expect(win2.locator('header').first()).toContainText('long.ts', { timeout: 15_000 });
    // 滚动:末尾行在视口内,开头行已滚出(CodeMirror 只渲染视口附近的行)
    await expect(win2.locator('.cm-line', { hasText: `line${LINES} =` })).toBeVisible({ timeout: 10_000 });
    await expect(win2.locator('.cm-line', { hasText: /^const line1 = 1;$/ })).toHaveCount(0);
    expect(await win2.locator('.cm-scroller').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    // 光标:聚焦(不点击,不改选区)后输入落在原光标处(文件末尾)
    await win2.locator('.cm-content').focus();
    await win2.keyboard.type('// tail');
    await expect(win2.locator('.cm-line').last()).toContainText('// tail');

    await editorTab(win2, 'README.md').click();
    await expect(editorModeButton(win2, EDITOR_MODE_PREVIEW)).toHaveAttribute('aria-checked', 'true');

    await editorTab(win2, 'pic.png').click();
    await expect(win2.locator(`${IMAGE_VIEWER} img`)).toBeVisible({ timeout: 10_000 });
    await expect(zoomText(win2)).toContainText('150%');
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});

// ── 恢复后的跳转不被拉回(VSCode restoreViewState 只设一次 scrollTop,之后没有对齐循环)────────────────
const JUMP_LINES = 3000;
const PLAIN = Array.from({ length: JUMP_LINES }, (_, i) => `const v${i + 1} = ${i + 1};${i + 1 === 2900 ? ' // needle' : ''}`).join('\n') + '\n';
const DOC_MD = Array.from({ length: JUMP_LINES / 2 }, (_, i) => `para ${i + 1}`).join('\n\n') + '\n';

/** 活动编辑器滚到中间(视口顶不在行边界上),返回 scrollTop。 */
async function scrollToMiddle(win: Page): Promise<number> {
  return win.locator('.cm-scroller').evaluate(async (el) => {
    el.scrollTop = Math.round(el.scrollHeight / 3) + 7;
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
    return el.scrollTop;
  });
}

/** 等恢复后的初始滚动应用(scrollTop > 0 且稳定几帧),返回此时的 scrollTop。 */
async function settledRestoredScroll(win: Page): Promise<number> {
  await expect.poll(() => win.locator('.cm-scroller').evaluate((el) => el.scrollTop), { timeout: 10_000 }).toBeGreaterThan(1000);
  return win.locator('.cm-scroller').evaluate(async (el) => {
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    return el.scrollTop;
  });
}

/** 若干帧后光标所在行(活动行)的文字与它是否完整落在视口内;活动行没渲染(在视口外)→ 不在视口内。 */
async function activeLineInView(win: Page): Promise<{ text: string; inView: boolean; top: number }> {
  return win.locator('.cm-scroller').evaluate(async (el) => {
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    const box = el.getBoundingClientRect();
    const line = el.querySelector('.cm-activeLine');
    const r = line?.getBoundingClientRect();
    return {
      text: line?.textContent ?? '',
      // 按行中点判:CodeMirror 按估算高度滚到末行时可差几像素(与恢复无关);被拉回时活动行根本不在视口附近
      inView: !!r && (r.top + r.bottom) / 2 > box.top && (r.top + r.bottom) / 2 < box.bottom,
      top: el.scrollTop,
    };
  });
}

/** 光标所在行落在视口内、行文字匹配,且 scrollTop 离恢复位置足够远(没被拉回)。 */
async function expectJumpedTo(win: Page, text: string | RegExp, restored: number): Promise<void> {
  await expect.poll(async () => (await activeLineInView(win)).inView, { timeout: 5_000 }).toBe(true);
  const after = await activeLineInView(win);
  expect(after.text).toMatch(text);
  expect(Math.abs(after.top - restored)).toBeGreaterThan(100);
}

const RESTART_JUMPS: ReadonlyArray<{ name: string; file: string; jump: (win: Page) => Promise<void>; target: string | RegExp }> = [
  { name: '⌘↓', file: 'plain.ts', jump: (w) => w.keyboard.press('ControlOrMeta+ArrowDown'), target: /^$/ },
  { name: 'Markdown 源码视图 ⌘↓', file: 'doc.md', jump: (w) => w.keyboard.press('ControlOrMeta+ArrowDown'), target: /^$/ },
  { name: 'PageDown', file: 'plain.ts', jump: (w) => w.keyboard.press('PageDown'), target: /^const v\d+ = \d+;/ },
  {
    name: '⌘F 输入后回车',
    file: 'plain.ts',
    jump: async (w) => {
      await w.keyboard.press('ControlOrMeta+KeyF');
      await expect(w.locator('.cm-search [name="search"]')).toBeFocused();
      await w.keyboard.type('needle');
      await w.keyboard.press('Enter');
    },
    target: 'const v2900 = 2900; // needle',
  },
  {
    name: '⌃G 转到行',
    file: 'plain.ts',
    jump: async (w) => {
      await w.keyboard.press('Control+g');
      await expect(w.getByRole('combobox', { name: QUICK_OPEN_SEARCH })).toHaveValue(':');
      await w.keyboard.type('2500');
      await w.keyboard.press('Enter');
    },
    target: 'const v2500 = 2500;',
  },
];

for (const { name, file, jump, target } of RESTART_JUMPS) {
  test(`重启后 ${name} 跳到目标,光标在视口内(不被拉回恢复位置)`, async () => {
    test.setTimeout(90_000);
    const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
    const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
    try {
      writeFileSync(path.join(ws, file), file.endsWith('.md') ? DOC_MD : PLAIN);
      seedExplorerJson(ud, { root: ws });
      const win1 = await launch(ud);
      await openWorkspaceFile(win1, [file]);
      await expect(win1.locator('.cm-content')).toBeVisible();
      expect(await scrollToMiddle(win1)).toBeGreaterThan(1000);
      await closeDiscardingUnsaved(apps.pop()!);

      const win2 = await launch(ud);
      await expect(win2.locator('header').first()).toContainText(file, { timeout: 15_000 });
      const restored = await settledRestoredScroll(win2);
      // 聚焦不点击(点击本身会改选区)
      await win2.locator('.cm-content').focus();
      await jump(win2);
      await expectJumpedTo(win2, target, restored);
    } finally {
      rmSync(ws, { recursive: true, force: true });
      rmSync(ud, { recursive: true, force: true });
    }
  });
}

test('⇧⌘T 重开(经同一 seed 恢复)后 ⌘↓ 生效,不被拉回恢复位置', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
    writeFileSync(path.join(ws, 'plain.ts'), PLAIN);
    seedExplorerJson(ud, { root: ws });
    const win = await launch(ud);
    await openWorkspaceFile(win, ['a.ts']);
    await openWorkspaceFile(win, ['plain.ts']);
    await expect(win.locator('.cm-content')).toBeVisible();
    expect(await scrollToMiddle(win)).toBeGreaterThan(1000);
    await win.locator('.cm-content').focus();
    await win.keyboard.press('ControlOrMeta+w');
    await expect(editorTab(win, 'plain.ts')).toHaveCount(0);

    await win.keyboard.press('ControlOrMeta+Shift+T');
    await expect(win.locator('header').first()).toContainText('plain.ts', { timeout: 10_000 });
    const restored = await settledRestoredScroll(win);
    await win.locator('.cm-content').focus();
    await win.keyboard.press('ControlOrMeta+ArrowDown');
    await expectJumpedTo(win, /^$/, restored);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});
