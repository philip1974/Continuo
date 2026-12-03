// 第 125 轮 B 组审计:输出面板弹出到 popout 子窗 / 关子窗收回主窗后视图跳到第 1 行,收回后自动滚动被悄悄锁上(之后的输出不跟随)。
// VSCode outputView.ts 只有显式光标移动才改 scrollLock;DOM 搬家不是用户滚动。
// BDD: src/__tests__/plugin-output-channel/、src/__tests__/dock-panel-switch-keep-view/
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { waitForTestHooks } from './helpers/app-ready';
import { DOCK_POPOUT } from './helpers/editor';

const ID = 'com.e2e.outscroll';
// onload 写 400 行;globalThis.__outWrite(k) 再写 k 行(测试里按需调用)。
const MAIN = `const { Plugin } = globalThis.co;
export default class OutScroll extends Plugin {
  onload() {
    let n = 0;
    globalThis.__outWrite = (k) => { for (let i = 0; i < k; i += 1) this.app.output.appendLine('scroll line ' + n++); };
    globalThis.__outWrite(400);
    const other = this.app.output.createOutputChannel('Out Other');
    for (let i = 0; i < 400; i += 1) other.appendLine('other line ' + i);
  }
}
`;
const BODY = `[data-output-channel="plugin:${ID}"]`;

let ud = '';
test.beforeEach(() => {
  ud = mkdtempSync(path.join(tmpdir(), 'continuo-outscroll-'));
  const dir = path.join(ud, 'plugins', ID);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: ID, name: 'Out Scroll', version: '1.0.0' }));
  writeFileSync(path.join(dir, 'main.js'), MAIN);
  writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([ID]));
});
test.afterEach(() => {
  rmSync(ud, { recursive: true, force: true });
});

/** 滚动位置与锁(aria-pressed = 已锁定)。 */
const view = (page: Page) =>
  page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel)!;
    const locked = el.parentElement!.querySelector('button[aria-pressed]')!.getAttribute('aria-pressed') === 'true';
    return { top: Math.round(el.scrollTop), max: el.scrollHeight - el.clientHeight, locked };
  }, BODY);

async function openChannel(app: ElectronApplication): Promise<Page> {
  const win = await app.firstWindow();
  await waitForTestHooks(win);
  await win.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.view.output'));
  const picker = win.locator('[data-output-channel-picker]');
  await expect(picker).toBeVisible({ timeout: 15_000 });
  await picker.click();
  await win.getByRole('menuitemradio', { name: 'Out Scroll' }).click();
  await expect(win.locator(BODY)).toContainText('scroll line 399');
  return win;
}

type View = Awaited<ReturnType<typeof view>>;

async function popOutAndBack(app: ElectronApplication, win: Page): Promise<{ child: View; back: View }> {
  await win.locator(BODY).locator('xpath=ancestor::*[contains(@class,"dv-groupview")]').getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => app.windows().length).toBeGreaterThan(1);
  const childWin = app.windows().find((w) => w !== win)!;
  await expect(childWin.locator(BODY)).toBeVisible({ timeout: 10_000 });
  await childWin.waitForTimeout(300);
  const child = await view(childWin);
  await app.evaluate(({ BrowserWindow }) => {
    const [main, ...rest] = BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id);
    for (const w of rest) w.close();
    main?.focus();
  });
  await expect.poll(() => app.windows().length).toBe(1);
  await expect(win.locator(BODY)).toBeVisible();
  await win.waitForTimeout(300);
  return { child, back: await view(win) };
}

test('未锁定:弹出到子窗 / 收回主窗后仍在底部、未锁定,之后的输出照常跟随', async () => {
  test.setTimeout(90_000);
  const app = await launchContinuo(ud);
  try {
    const win = await openChannel(app);
    await expect.poll(async () => (await view(win)).top).toBeGreaterThan(0);
    const before = await view(win);
    expect(before.locked).toBe(false);
    expect(before.top).toBe(before.max);

    const { child, back } = await popOutAndBack(app, win);
    expect(child.locked).toBe(false);
    expect(child.top).toBe(child.max);
    expect(back.locked).toBe(false);
    expect(back.top).toBe(back.max);

    await win.evaluate(() => (globalThis as unknown as { __outWrite: (k: number) => void }).__outWrite(50));
    await expect(win.locator(BODY)).toContainText('scroll line 449');
    await expect.poll(async () => {
      const v = await view(win);
      return v.max - v.top;
    }).toBe(0);
    expect((await view(win)).locked).toBe(false);
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

test('已锁定:弹出到子窗 / 收回主窗后停在原位置、仍锁定', async () => {
  test.setTimeout(90_000);
  const app = await launchContinuo(ud);
  try {
    const win = await openChannel(app);
    await expect.poll(async () => (await view(win)).top).toBeGreaterThan(0);
    await win.locator(BODY).hover();
    await win.mouse.wheel(0, -2000);
    await expect.poll(async () => (await view(win)).locked).toBe(true);
    await win.waitForTimeout(600); // 滚轮动画结束
    const before = await view(win);
    expect(before.top).toBeGreaterThan(0);
    expect(before.top).toBeLessThan(before.max);

    const { child, back } = await popOutAndBack(app, win);
    expect(child).toEqual(before);
    expect(back).toEqual(before);
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

// 第 216 轮 B 组:VSCode OutputEditor.setInput 末尾无条件 revealLastLine() —— 锁定时切换通道也显示新通道末尾,锁定不变。
test('已锁定:切换到另一通道 → 显示新通道末尾,仍锁定', async () => {
  test.setTimeout(90_000);
  const app = await launchContinuo(ud);
  try {
    const win = await openChannel(app);
    await expect.poll(async () => (await view(win)).top).toBeGreaterThan(0);
    await win.locator(BODY).hover();
    await win.mouse.wheel(0, -2000);
    await expect.poll(async () => (await view(win)).locked).toBe(true);
    await win.waitForTimeout(600);
    expect((await view(win)).top).toBeLessThan((await view(win)).max);

    await win.locator('[data-output-channel-picker]').click();
    await win.getByRole('menuitemradio', { name: 'Out Other' }).click();
    const other = win.locator('[data-output-channel]');
    await expect(other).toContainText('other line 399');
    const state = await other.evaluate((el) => ({
      gap: el.scrollHeight - el.clientHeight - el.scrollTop,
      locked: el.parentElement!.querySelector('button[aria-pressed]')!.getAttribute('aria-pressed') === 'true',
    }));
    expect(state.gap).toBeLessThanOrEqual(1);
    expect(state.locked).toBe(true);
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
