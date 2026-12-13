// 编辑器状态跨重启 / 切 tab 保持(VSCode:编辑器视图状态、Markdown 预览、图片预览缩放随会话恢复)。
// BDD: src/__tests__/editor-state-restart/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { EDITOR_MODE_PREVIEW, editorModeButton, editorTab, openWorkspaceFile } from './helpers/editor';
import { waitForTestHooks } from './helpers/app-ready';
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

// ── 自动换行的长段落:视口顶落在某段换行后的中间(行内偏移数百像素)────────────────
/** 若干段长度不一的长段落(每段一行、约 4~9 千字符,前缀 `P<n>:` 唯一),段间空行(约 1MB)。 */
const WRAPPED_MD =
  Array.from({ length: 160 }, (_, i) => {
    const words = 600 + ((i * 37) % 900);
    return `P${i + 1}: ` + Array.from({ length: words }, (_, j) => `w${(i * 7 + j * 13) % 97}x${j % 9}`).join(' ');
  }).join('\n\n') + '\n';

/** 视口顶部第一行(底边在视口顶之下)的前缀与它的行顶相对视口顶的偏移(换行长行在视口顶之上时为负)。 */
async function wrappedTopOf(win: Page): Promise<{ top: number; prefix: string; lineOffset: number }> {
  return win.locator('.cm-scroller').evaluate(async (el) => {
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    const box = el.getBoundingClientRect();
    const first = [...el.querySelectorAll('.cm-line')].find((l) => l.getBoundingClientRect().bottom > box.top + 1);
    return {
      top: el.scrollTop,
      prefix: /^P\d+:/.exec(first?.textContent ?? '')?.[0] ?? '',
      lineOffset: first ? first.getBoundingClientRect().top - box.top : NaN,
    };
  });
}

test('重启:自动换行的 Markdown 源码滚到约 77%(视口顶在长段落中间)→ 原首段行顶到视口顶的偏移不变', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    writeFileSync(path.join(ws, 'wrapped.md'), WRAPPED_MD);
    seedExplorerJson(ud, { root: ws });
    const win1 = await launch(ud);
    await waitForTestHooks(win1);
    await win1.evaluate(() => globalThis.__continuoTest!.setSettingValue('editor.wordWrap', true));
    await openWorkspaceFile(win1, ['wrapped.md']);
    await expect(win1.locator('.cm-content.cm-lineWrapping')).toBeVisible();
    // 滚到约 77%,再让视口顶落进一段长段落的中段(行顶在视口顶之上数百像素)。恢复后头几帧 CodeMirror 的锚定补偿与 DOM 里
    // 上方占位的变化交替出现:修复前补偿一出现就停止再对齐,稳定后差 3~10px,有时错开到别的段落(报告中约 509px)
    await win1.locator('.cm-scroller').evaluate(async (el) => {
      el.scrollTop = Math.round(el.scrollHeight * 0.77);
      for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    });
    await win1.locator('.cm-scroller').evaluate(async (el) => {
      const box = el.getBoundingClientRect();
      const below = [...el.querySelectorAll('.cm-line')].filter((l) => l.getBoundingClientRect().top >= box.top);
      const tall = below.reduce<Element | undefined>(
        (a, b) => (!a || b.getBoundingClientRect().height > a.getBoundingClientRect().height ? b : a),
        undefined,
      );
      const r = tall?.getBoundingClientRect();
      if (r) el.scrollTop += Math.round(r.top - box.top + Math.min(r.height * 0.6, 700));
      for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    });
    const before = await wrappedTopOf(win1);
    expect(before.prefix).not.toBe('');
    expect(before.lineOffset).toBeLessThan(-100);
    await closeDiscardingUnsaved(apps.pop()!);

    const win2 = await launch(ud);
    await expect(win2.locator('header').first()).toContainText('wrapped.md', { timeout: 15_000 });
    await expect(win2.locator('.cm-line', { hasText: before.prefix }).first()).toBeVisible({ timeout: 10_000 });
    const offset = await win2.locator('.cm-scroller').evaluate(async (el, prefix) => {
      for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));
      const line = [...el.querySelectorAll('.cm-line')].find((l) => (l.textContent ?? '').startsWith(`${prefix} `));
      return line ? line.getBoundingClientRect().top - el.getBoundingClientRect().top : NaN;
    }, before.prefix);
    // 原首段仍是首可见行,且行顶到视口顶的偏移不变(视口顶落在同一屏幕行的同一位置)
    expect((await wrappedTopOf(win2)).prefix).toBe(before.prefix);
    expect(Math.abs(offset - before.lineOffset)).toBeLessThanOrEqual(2);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});

// ── 恢复后不滚动直接改字号:视口顶仍是恢复的那一行 ────────────────
/** 视口顶部第一行(底边在视口顶之下)的文字。 */
async function topLineText(win: Page): Promise<string> {
  return win.locator('.cm-scroller').evaluate(async (el) => {
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    const box = el.getBoundingClientRect();
    return [...el.querySelectorAll('.cm-line')].find((l) => l.getBoundingClientRect().bottom > box.top + 1)?.textContent ?? '';
  });
}

test('重启恢复到文件深处后不滚动直接放大字号:视口顶仍是恢复的那一行', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    // 4 万行:视口顶的「滚过高度」约 50 万像素,祖先缩放(原面板进场动画 scale 0.98→1,现只淡入)里按屏幕距离查行会差上百行
    writeFileSync(path.join(ws, 'deep.ts'), Array.from({ length: 40_000 }, (_, i) => `const v${i + 1} = ${i + 1};`).join('\n') + '\n');
    seedExplorerJson(ud, { root: ws });
    const win1 = await launch(ud);
    await openWorkspaceFile(win1, ['deep.ts']);
    await expect(win1.locator('.cm-content')).toBeVisible();
    await win1.locator('.cm-scroller').evaluate(async (el) => {
      el.scrollTop = Math.round(el.scrollHeight * 0.7);
      for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
    });
    const before = await topLineText(win1);
    expect(before).toMatch(/^const v\d+ = /);
    await closeDiscardingUnsaved(apps.pop()!);

    const win2 = await launch(ud);
    await expect(win2.locator('header').first()).toContainText('deep.ts', { timeout: 15_000 });
    await expect(win2.locator('.cm-line', { hasText: before }).first()).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => topLineText(win2)).toBe(before);
    await waitForTestHooks(win2);
    expect(await win2.evaluate(() => globalThis.__continuoTest!.executeCommand('editor.action.fontZoomIn'))).toBe(true);
    await expect.poll(() => topLineText(win2)).toBe(before);
    // 再看一会儿:不是先对后跳
    await win2.waitForTimeout(500);
    expect(await topLineText(win2)).toBe(before);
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
  // 守护用例(无鉴别力):在 ee80a7ee(无次数上限、不按自写值判断的再对齐)上同样通过(逐字输入与一次填入 `:2500` 都试过;
  // 原因未查实,推测输入时的预览滚动先解除了再对齐)。只防将来回归,不证明 18126a49 的修复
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

// ── 别的滚动目标(经 scrollHandler 的 scrollIntoView 效果)/ 打开到行的目标是尚未挂载的恢复 tab ────────────────

/** 光标所在行完整落在视口内、文字匹配,离恢复位置 > 100px;0.6s 后仍如此(没被之后的再对齐拉回)。 */
async function expectLandedAndStays(win: Page, text: string, restored: number): Promise<void> {
  const fully = () =>
    win.locator('.cm-scroller').evaluate((el) => {
      const box = el.getBoundingClientRect();
      const r = el.querySelector('.cm-activeLine')?.getBoundingClientRect();
      return {
        text: el.querySelector('.cm-activeLine')?.textContent ?? '',
        inView: !!r && r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
        top: el.scrollTop,
      };
    });
  await expect.poll(async () => (await fully()).inView, { timeout: 5_000 }).toBe(true);
  await win.waitForTimeout(600);
  const after = await fully();
  expect(after).toMatchObject({ text, inView: true });
  expect(Math.abs(after.top - restored)).toBeGreaterThan(100);
}

const OUTLINE = /^(大纲|Outline|개요)$/;
const OUTLINE_FILTER = /^(筛选|Filter|필터)$/;
const SEARCH_QUERY = /^(搜索|Search|검색)$/;
const SEARCH_RESULTS = /^(搜索结果|Search results|검색 결과)$/;
const OUTLINE_MD = Array.from({ length: 400 }, (_, i) => `## Section ${i + 1}\n\nbody ${i + 1}\n`).join('\n');

test('重启后在 Markdown 源码里点大纲项:跳到该标题,不被拉回恢复位置', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    writeFileSync(path.join(ws, 'doc.md'), OUTLINE_MD);
    seedExplorerJson(ud, { root: ws });
    const win1 = await launch(ud);
    await openWorkspaceFile(win1, ['doc.md']);
    await expect(win1.locator('.cm-content')).toBeVisible();
    expect(await scrollToMiddle(win1)).toBeGreaterThan(1000);
    await closeDiscardingUnsaved(apps.pop()!);

    const win2 = await launch(ud);
    await expect(win2.locator('header').first()).toContainText('doc.md', { timeout: 15_000 });
    const restored = await settledRestoredScroll(win2);
    await win2.getByRole('button', { name: OUTLINE }).click();
    const tree = win2.getByRole('tree', { name: OUTLINE });
    await expect(tree).toBeVisible();
    // 树虚拟化:过滤出该节再点
    await win2.getByRole('textbox', { name: OUTLINE_FILTER }).fill('Section 390');
    await tree.getByRole('treeitem', { name: 'Section 390', exact: true }).click();
    await expectLandedAndStays(win2, '## Section 390', restored);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});

/**
 * 上次会话 plain.ts 滚到中间、活动 tab 是 a.ts → 重启后 plain.ts 是尚未挂载的恢复 tab;open 把它打开到 2900 行。
 * 返回上次会话 plain.ts 的 scrollTop(恢复位置)。
 */
async function restartWithUnmountedRestoredTab(ud: string, ws: string, extra: Record<string, string>): Promise<{ win: Page; restored: number }> {
  writeFileSync(path.join(ws, 'plain.ts'), PLAIN);
  for (const [name, text] of Object.entries(extra)) writeFileSync(path.join(ws, name), text);
  seedExplorerJson(ud, { root: ws });
  const win1 = await launch(ud);
  await openWorkspaceFile(win1, ['plain.ts']);
  await expect(win1.locator('.cm-content')).toBeVisible();
  const restored = await scrollToMiddle(win1);
  expect(restored).toBeGreaterThan(1000);
  await openWorkspaceFile(win1, ['a.ts']);
  await expect(win1.locator('header').first()).toContainText('a.ts');
  await closeDiscardingUnsaved(apps.pop()!);
  const win = await launch(ud);
  await expect(win.locator('header').first()).toContainText('a.ts', { timeout: 15_000 });
  await expect(win.locator('.cm-content')).toContainText(Object.values(extra)[0]!.split('\n')[0]!, { timeout: 10_000 });
  return { win, restored };
}

test('重启后从搜索结果打开到行(目标是尚未挂载的恢复 tab):落在该行,不被拉回恢复位置', async () => {
  test.setTimeout(90_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    const { win, restored } = await restartWithUnmountedRestoredTab(ud, ws, { 'a.ts': 'export const a = 1;\n' });
    await waitForTestHooks(win);
    await win.keyboard.press('ControlOrMeta+Shift+KeyF');
    const input = win.getByRole('textbox', { name: SEARCH_QUERY });
    await expect(input).toBeFocused({ timeout: 10_000 });
    await input.fill('needle');
    const match = win.getByRole('tree', { name: SEARCH_RESULTS }).getByRole('treeitem').nth(1);
    await expect(match).toContainText('needle', { timeout: 10_000 });
    await match.click();
    await expect(win.locator('header').first()).toContainText('plain.ts', { timeout: 10_000 });
    await expectLandedAndStays(win, 'const v2900 = 2900; // needle', restored);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});

test('重启后 F12 转到定义(跨文件,目标是尚未挂载的恢复 tab):落在声明行,不被拉回恢复位置', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'continuo-state-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'continuo-state-ws-'));
  try {
    // plain.ts 第 2900 行改成导出的函数声明
    const lines = PLAIN.split('\n');
    lines[2899] = 'export function target(): number { return 1; }';
    const { win, restored } = await restartWithUnmountedRestoredTab(ud, ws, {
      'a.ts': "import { target } from './plain';\nexport const a = target();\n",
      'tsconfig.json': '{"compilerOptions":{"strict":true,"module":"esnext","moduleResolution":"bundler"}}',
      'plain.ts': lines.join('\n'),
    });
    const at = await win.locator('.cm-content').evaluate((root) => {
      const line = [...root.querySelectorAll('.cm-line')].find((l) => l.textContent!.includes('= target()'))!;
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let skip = line.textContent!.indexOf('target()') + 2;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (skip < n.textContent!.length) {
          const range = document.createRange();
          range.setStart(n, skip);
          range.setEnd(n, skip + 1);
          const r = range.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        skip -= n.textContent!.length;
      }
      throw new Error('target() not rendered');
    });
    await win.mouse.click(at.x, at.y);
    await win.keyboard.press('F12');
    await expect(win.locator('header').first()).toContainText('plain.ts', { timeout: 30_000 });
    await expectLandedAndStays(win, 'export function target(): number { return 1; }', restored);
  } finally {
    rmSync(ws, { recursive: true, force: true });
    rmSync(ud, { recursive: true, force: true });
  }
});
