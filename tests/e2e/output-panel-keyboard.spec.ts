// 第 159 轮 B 组审计:输出面板鼠标点进文字后焦点落到外层根(tabIndex=-1),PageUp / ↑ / Home 到不了滚动区 —— 既不滚动也不锁定;
// ⌘A 选中整个页面。VSCode 输出视图点击后编辑器获焦,PageUp 滚动并离开最后一行即锁定;⌘A 只选中输出内容。
// BDD: src/__tests__/plugin-output-channel/
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { waitForTestHooks } from './helpers/app-ready';

const ID = 'com.e2e.outkeys';
const MAIN = `const { Plugin } = globalThis.co;
export default class OutKeys extends Plugin {
  onload() {
    for (let i = 0; i < 400; i += 1) this.app.output.appendLine('key line ' + i);
  }
}
`;
const BODY = `[data-output-channel="plugin:${ID}"]`;

let ud = '';
test.beforeEach(() => {
  ud = mkdtempSync(path.join(process.env.CONTINUO_E2E_TMPDIR ?? tmpdir(), 'continuo-outkeys-'));
  const dir = path.join(ud, 'plugins', ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: ID, name: 'Out Keys', version: '1.0.0' }));
  writeFileSync(path.join(dir, 'main.js'), MAIN);
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([ID]));
});
test.afterEach(() => {
  rmSync(ud, { recursive: true, force: true });
});

const view = (page: Page) =>
  page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)!;
    const locked = el.parentElement!.querySelector('button[aria-pressed]')!.getAttribute('aria-pressed') === 'true';
    return { top: Math.round(el.scrollTop), max: el.scrollHeight - el.clientHeight, locked, focused: document.activeElement === el };
  }, BODY);

test('鼠标点进输出文字 → 焦点在滚动区;PageUp 往上滚并锁定自动滚动;⌘A 只选中输出内容', async () => {
  test.setTimeout(90_000);
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForTestHooks(win);
    await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'));
    const picker = win.locator('[data-output-channel-picker]');
    await expect(picker).toBeVisible({ timeout: 15_000 });
    await picker.click();
    await win.getByRole('menuitemradio', { name: 'Out Keys' }).click();
    await expect(win.locator(BODY)).toContainText('key line 399');
    await expect.poll(async () => (await view(win)).top).toBeGreaterThan(0);

    await win.locator(BODY).getByText('key line 399', { exact: true }).click();
    const before = await view(win);
    expect(before.focused).toBe(true);
    expect(before.locked).toBe(false);
    expect(before.top).toBe(before.max);

    await win.keyboard.press('PageUp');
    await expect.poll(async () => (await view(win)).locked).toBe(true);
    await expect.poll(async () => (await view(win)).top).toBeLessThan(before.max);

    await win.keyboard.press('ControlOrMeta+a');
    const selection = await win.evaluate((sel) => {
      const body = document.querySelector(sel)!;
      const s = document.getSelection()!;
      const range = s.rangeCount > 0 ? s.getRangeAt(0) : null;
      return { inside: range !== null && body.contains(range.commonAncestorContainer), text: s.toString() };
    }, BODY);
    expect(selection.inside).toBe(true);
    expect(selection.text).toContain('key line 0');
    expect(selection.text).toContain('key line 399');
    expect(selection.text).not.toContain('Out Keys');
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

// 第 318 轮 B 组:持续有输出(每秒 20 行)时 End / ⌘↓ 滚回底部不能恢复自动跟随 —— 键盘滚动是动画,目标在按键时定,停下时离
// 新的底部差几行。按键时的底部也算底部(VSCode repl.ts 按内容变化前的 scrollHeight 判断);PageUp 仍锁定。
const STREAM_ID = 'com.e2e.outstream';
const STREAM_MAIN = `const { Plugin } = globalThis.co;
export default class OutStream extends Plugin {
  onload() {
    for (let i = 0; i < 400; i += 1) this.app.output.appendLine('stream line ' + i);
    let n = 400;
    this.timer = setInterval(() => this.app.output.appendLine('stream line ' + n++), 50);
  }
  onunload() {
    clearInterval(this.timer);
  }
}
`;
const STREAM_BODY = `[data-output-channel="plugin:${STREAM_ID}"]`;

test('每秒 20 行持续写入:PageUp 锁定后 End / ⌘↓ 滚回底部即恢复自动跟随,PageUp 仍锁定', async () => {
  test.setTimeout(90_000);
  const dir = path.join(ud, 'plugins', STREAM_ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: STREAM_ID, name: 'Out Stream', version: '1.0.0' }));
  writeFileSync(path.join(dir, 'main.js'), STREAM_MAIN);
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([STREAM_ID]));
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForTestHooks(win);
    await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'));
    await expect(win.locator(STREAM_BODY)).toContainText('stream line 450', { timeout: 15_000 });
    await win.locator(STREAM_BODY).focus();
    const state = () =>
      win.evaluate((sel) => {
        const el = document.querySelector<HTMLElement>(sel)!;
        const locked = el.parentElement!.querySelector('button[aria-pressed]')!.getAttribute('aria-pressed') === 'true';
        return { locked, gap: el.scrollHeight - el.clientHeight - el.scrollTop, focused: document.activeElement === el };
      }, STREAM_BODY);
    expect((await state()).focused).toBe(true);
    await expect.poll(async () => (await state()).locked).toBe(false);

    for (const key of ['End', process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End']) {
      await win.keyboard.press('PageUp');
      await expect.poll(async () => (await state()).locked).toBe(true);
      await win.waitForTimeout(500); // 锁定期间继续写入:不再跟到底
      expect((await state()).gap).toBeGreaterThan(20);
      expect((await state()).locked).toBe(true);

      await win.keyboard.press(key);
      await expect.poll(async () => (await state()).locked, { timeout: 3_000 }).toBe(false);
      await win.waitForTimeout(300); // 恢复跟随:之后的写入照常跟到底
      await expect.poll(async () => (await state()).gap).toBeLessThanOrEqual(4);
    }
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

// 第 294 轮 B 组:⇧⌘U 后焦点落在标题栏通道下拉按钮(内容第一个可 Tab 控件)上,PageUp 不滚、⌘A 选中整页。VSCode
// OutputViewPane.focus() 聚焦输出编辑器。自动滚动按钮图标同 VSCode registerToggleAutoScrollAction:未锁定显示 lock,锁定显示 unlock。
test('⇧⌘U 显示输出 → 焦点在输出内容区;PageUp 滚动并锁定;⌘A 只选输出;锁图标随状态', async () => {
  test.setTimeout(90_000);
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForTestHooks(win);
    const lockPath = () => win.locator(`${BODY}`).locator('xpath=..').locator('button[aria-pressed] svg path').getAttribute('d');
    // 先显示一次等插件写完(之前按 ⇧⌘U 落到的是空输出面板),再让另一组(调试视图)获焦,然后按 ⇧⌘U
    await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'));
    await expect(win.locator(BODY)).toContainText('key line 399', { timeout: 15_000 });
    await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.debug'));
    await expect.poll(async () => (await view(win)).focused).toBe(false);
    await win.keyboard.press('Shift+ControlOrMeta+u');
    await expect.poll(async () => (await view(win)).focused).toBe(true);
    const before = await view(win);
    expect(before.locked).toBe(false);
    expect(before.top).toBe(before.max);
    const unlockedPath = await lockPath();

    await win.keyboard.press('PageUp');
    await expect.poll(async () => (await view(win)).locked).toBe(true);
    await expect.poll(async () => (await view(win)).top).toBeLessThan(before.max);
    // 未锁定显示 lock(闭合的锁梁 …v2),锁定显示 unlock
    expect(unlockedPath).toContain('0 0 1 5 0v2');
    expect(await lockPath()).not.toContain('0 0 1 5 0v2');

    await win.keyboard.press('ControlOrMeta+a');
    const selection = await win.evaluate((sel) => {
      const body = document.querySelector(sel)!;
      const s = document.getSelection()!;
      const range = s.rangeCount > 0 ? s.getRangeAt(0) : null;
      return { inside: range !== null && body.contains(range.commonAncestorContainer), text: s.toString() };
    }, BODY);
    expect(selection.inside).toBe(true);
    expect(selection.text).toContain('key line 0');
    expect(selection.text).not.toContain('Out Keys');
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
