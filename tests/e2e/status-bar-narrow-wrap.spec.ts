// 状态栏窄窗口与数字宽度(第 313 轮 B 组;BDD: src/__tests__/status-bar/「窄宽不折行」):
//  1. 窗口 586–600 宽(长分支名 + 隐藏侧栏 + 打开文件):每项要么完整可见、要么整项看不见(VSCode .right-items flex-wrap:放不下的
//     项整项换到第二行),此前右端「LF」被裁成半截;Tab 停靠点与方向键只落在可见项上
//  2. 数字等宽(VSCode .statusbar-item tabular-nums):列 1–9 时位置项宽度不变,左边的项不左右跳
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { openWorkspaceFile } from './helpers/editor';
import { SIDEBAR_HIDDEN_TEXT } from './helpers/explorer';

const BRANCH = 'feature/very-long-branch-name-for-statusbar-overflow-check';

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const parent = mkdtempSync(path.join(tmpdir(), 'sb-wrap-'));
    const root = path.join(parent, 'my-project');
    mkdirSync(root);
    writeFileSync(path.join(root, 'main.ts'), 'const value = 1;\n');
    // 第二行很长:光标移到行尾时位置项(列号多几位)变宽
    writeFileSync(path.join(root, 'long.ts'), `a\n${'x'.repeat(5000)}`);
    execFileSync('git', ['init', '-q', '-b', BRANCH], { cwd: root });
    await use(root);
    rmSync(parent, { recursive: true, force: true });
  },
});

async function resize(app: ElectronApplication, window: Page, w: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0]!.setSize(width, 700), w);
  await expect.poll(() => window.evaluate(() => globalThis.innerWidth)).toBe(w);
}

/**
 * 状态栏项(按钮 / role=button)相对其可见框(footer 与其间各个裁剪祖先框的交集):完整在框内 / 完全在框外(换走)/ 其它(被裁半截)。
 * 不依赖实现的结构(组 / 换行容器),修复前后同一判据。
 */
const layout = (window: Page) =>
  window.evaluate(() => {
    const footer = document.querySelector<HTMLElement>('footer[data-statusbar]')!;
    const partial: string[] = [];
    const visible: string[] = [];
    let hidden = 0;
    for (const item of footer.querySelectorAll<HTMLElement>('button, [role="button"]')) {
      const r = item.getBoundingClientRect();
      if (r.width === 0 || !item.checkVisibility()) continue;
      const f = footer.getBoundingClientRect();
      let box = { left: f.left, right: f.right, top: f.top, bottom: f.bottom };
      for (let a = item.parentElement; a && a !== footer; a = a.parentElement) {
        if (getComputedStyle(a).overflow === 'visible') continue;
        const c = a.getBoundingClientRect();
        box = { left: Math.max(box.left, c.left), right: Math.min(box.right, c.right), top: Math.max(box.top, c.top), bottom: Math.min(box.bottom, c.bottom) };
      }
      const name = (item.textContent ?? '').trim();
      if (r.left >= box.right - 0.5 || r.right <= box.left + 0.5 || r.top >= box.bottom - 0.5 || r.bottom <= box.top + 0.5) hidden += 1;
      else if (r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5) visible.push(name);
      else partial.push(`${name} [${r.left.toFixed(1)}-${r.right.toFixed(1)} in ${box.left.toFixed(1)}-${box.right.toFixed(1)}]`);
    }
    return { partial, visible, hidden };
  });

/** 焦点元素是状态栏里完整可见的项。 */
const focusedFullyVisible = async (window: Page): Promise<string> => {
  const { visible } = await layout(window);
  const name = await window.evaluate(() => {
    const el = document.activeElement;
    return el?.closest('footer[data-statusbar]') ? (el.textContent ?? '').trim() : null;
  });
  return name !== null && visible.includes(name) ? 'ok' : `focused ${name} not in visible ${JSON.stringify(visible)}`;
};

test('586–600 宽:状态栏每项要么完整可见、要么整项隐藏;Tab 停靠点与方向键只落在可见项', async ({ window, electronApp }) => {
  test.setTimeout(120_000);
  const footer = window.locator('footer[data-statusbar]');
  await openWorkspaceFile(window, ['main.ts']);
  await expect(footer.locator('[data-statusbar-git-branch]')).toHaveText(BRANCH, { timeout: 15_000 });
  await expect(footer.locator('[data-statusbar-eol]')).toHaveText('LF');
  await window.locator('.cm-content').first().click();
  await window.keyboard.press('ControlOrMeta+B');
  await expect(window.locator('aside[data-workbench-part="sidebar"]')).toBeHidden();
  await expect(footer).toContainText(SIDEBAR_HIDDEN_TEXT);

  let sawWrapped = false;
  for (const w of [600, 598, 596, 594, 592, 590, 588, 586]) {
    await resize(electronApp, window, w);
    await expect.poll(async () => (await layout(window)).partial, { message: `width ${w}` }).toEqual([]);
    const { visible, hidden } = await layout(window);
    expect(visible.length, `width ${w}`).toBeGreaterThan(0);
    if (hidden > 0) sawWrapped = true;
    // Tab 停靠点(ResizeObserver 对账后)在可见项上;从它出发 → 走一圈,焦点始终在可见项上
    await expect
      .poll(() =>
        window.evaluate(() => {
          const stop = document.querySelector<HTMLElement>('footer[data-statusbar] [tabindex="0"]');
          stop?.focus();
          return stop !== null;
        }),
      )
      .toBe(true);
    await expect.poll(() => focusedFullyVisible(window), { message: `stop at width ${w}` }).toBe('ok');
    for (let i = 0; i < visible.length + 1; i++) {
      await window.keyboard.press('ArrowRight');
      expect(await focusedFullyVisible(window), `ArrowRight #${i} at width ${w}`).toBe('ok');
    }
    await window.keyboard.press('End');
    expect(await focusedFullyVisible(window), `End at width ${w}`).toBe('ok');
    await window.keyboard.press('Escape');
  }
  // 这个宽度区间确实有项被换走(不是因为全都放得下才通过)
  expect(sawWrapped).toBe(true);
});

/** 「LF」项:没渲染(容器查询隐藏)→ null;完整可见 → true;整项换走 → false。 */
async function eolShown(window: Page): Promise<boolean | null> {
  await expect.poll(async () => (await layout(window)).partial).toEqual([]);
  const rendered = await window.evaluate(() => document.querySelector('footer [data-statusbar-eol]')?.checkVisibility() ?? false);
  if (!rendered) return null;
  return (await layout(window)).visible.includes('LF');
}

// 第 314 轮:焦点所在的项被换到看不见的第二行后,方向键 / Home 曾不处理(焦点不在可见项里),键盘卡在看不见的项上
test('焦点在「LF」上时窗口变窄把它换走:← / Home 离开到可见项', async ({ window, electronApp }) => {
  test.setTimeout(120_000);
  await resize(electronApp, window, 1100);
  const footer = window.locator('footer[data-statusbar]');
  await openWorkspaceFile(window, ['main.ts']);
  await expect(footer.locator('[data-statusbar-eol]')).toHaveText('LF');
  await footer.locator('[data-statusbar-eol]').focus();
  let width = 1100;
  while ((await eolShown(window)) !== false) {
    width -= 20;
    expect(width, 'LF 应在容器查询隐藏它之前被换走').toBeGreaterThan(500);
    await resize(electronApp, window, width);
  }
  // 焦点不因换走自动移动
  await expect(footer.locator('[data-statusbar-eol]')).toBeFocused();
  await window.keyboard.press('ArrowLeft');
  expect(await focusedFullyVisible(window)).toBe('ok');
  await footer.locator('[data-statusbar-eol]').focus();
  await window.keyboard.press('Home');
  expect(await focusedFullyVisible(window)).toBe('ok');
});

// 第 314 轮:光标移到长行末尾,位置项变宽把停靠点「LF」换走 —— 只改项尺寸,曾不对账,F6 落到看不见的「LF」
test('停靠点「LF」被变宽的位置项换走 → F6 落在可见项', async ({ window, electronApp }) => {
  test.setTimeout(120_000);
  await resize(electronApp, window, 1100);
  const footer = window.locator('footer[data-statusbar]');
  const lf = footer.locator('[data-statusbar-eol]');
  await openWorkspaceFile(window, ['long.ts']);
  await expect(lf).toHaveText('LF');
  await expect(footer.locator('[data-statusbar-selection]')).toHaveText(/(1.*1)$/);
  // 二分出光标在文首时「LF」刚好放得下的最窄宽度
  let hi = 1100;
  let lo = hi;
  while ((await eolShown(window)) !== false) {
    hi = lo;
    lo -= 40;
    expect(lo, 'LF 应在容器查询隐藏它之前被换走').toBeGreaterThan(500);
    await resize(electronApp, window, lo);
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    await resize(electronApp, window, mid);
    if (await eolShown(window)) hi = mid;
    else lo = mid;
  }
  await resize(electronApp, window, hi);
  expect(await eolShown(window)).toBe(true);
  // 「LF」成为停靠点,Esc 回编辑器(光标不动),光标移到长行末尾
  await lf.focus();
  await window.keyboard.press('Escape');
  await expect(window.locator('.cm-content').first()).toBeFocused();
  await window.keyboard.press('ControlOrMeta+End');
  await expect(footer.locator('[data-statusbar-selection]')).toHaveText(/5001$/);
  expect(await eolShown(window)).toBe(false);
  await expect(lf).toHaveAttribute('tabindex', '-1');
  await window.keyboard.press('F6');
  await expect.poll(() => focusedFullyVisible(window)).toBe('ok');
});

// 第 315 轮:右侧插件项(在换行组之外)文字变长把左组压窄,停靠点「分支」被换走 —— 只改插件项的文本节点,footer 与组内各项
// 尺寸都不变,曾不对账,F6 落到看不见的分支项。真实第三方插件(userData/plugins/<id>)贡献右侧状态栏项,命令让文字变长。
test.describe('右侧插件项变宽', () => {
  const PLUGIN_ID = 'acme.grow';
  const MAIN_JS = `
const { Plugin, React } = globalThis.co;
const h = React.createElement;
let grow = null;
function Grow() {
  const [text, setText] = React.useState('p');
  grow = () => setText((t) => t + 'xxxxx');
  return h('span', { 'data-acme-grow': '' }, text);
}
export default class AcmeGrow extends Plugin {
  async onload() {
    this.addStatusBarItem({ id: 'acme.grow.item', side: 'right', render: () => h(Grow) });
    this.addCommand({ id: 'acme.grow.more', title: 'Acme grow', fn: () => grow?.() });
  }
}
`;
  test.use({
    // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
    userDataDir: async ({}, use) => {
      const ud = mkdtempSync(path.join(tmpdir(), 'sb-wrap-ud-'));
      const dir = path.join(ud, 'plugins', PLUGIN_ID);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id: PLUGIN_ID, name: 'Acme Grow', version: '1.0.0' }));
      writeFileSync(path.join(dir, 'main.js'), MAIN_JS);
      writeFileSync(path.join(ud, 'plugins', '_enabled.json'), JSON.stringify([PLUGIN_ID]));
      await use(ud);
      rmSync(ud, { recursive: true, force: true });
    },
  });

  test('停靠点「分支」被变宽的右侧插件项换走 → F6 落在可见项', async ({ window, electronApp }) => {
    test.setTimeout(120_000);
    await resize(electronApp, window, 1000);
    await waitForTestHooks(window);
    const footer = window.locator('footer[data-statusbar]');
    const branch = footer.locator('[data-statusbar-git-branch]');
    await openWorkspaceFile(window, ['main.ts']);
    await expect(branch).toContainText(BRANCH, { timeout: 15_000 });
    const grown = footer.locator('[data-acme-grow]');
    await expect(grown).toHaveText('p', { timeout: 15_000 });
    const branchShown = async (): Promise<boolean> => {
      await expect.poll(async () => (await layout(window)).partial).toEqual([]);
      return (await layout(window)).visible.includes(BRANCH);
    };
    expect(await branchShown()).toBe(true);
    // 「分支」成为停靠点,Esc 回编辑器
    await branch.focus();
    await window.keyboard.press('Escape');
    await expect(window.locator('.cm-content').first()).toBeFocused();
    await expect(branch).toHaveAttribute('tabindex', '0');
    let steps = 0;
    while (await branchShown()) {
      steps += 1;
      expect(steps, '分支项应被变宽的插件项换走').toBeLessThan(40);
      await window.evaluate(() => globalThis.__continuoTest!.executeCommand('acme.grow.more'));
      await expect(grown).toHaveText(`p${'xxxxx'.repeat(steps)}`);
    }
    await expect(branch).toHaveAttribute('tabindex', '-1');
    await window.keyboard.press('F6');
    await expect.poll(() => focusedFullyVisible(window)).toBe('ok');
  });
});

test('数字等宽:光标在列 1–9 时位置项宽度不变', async ({ window, electronApp }) => {
  await resize(electronApp, window, 1200);
  await openWorkspaceFile(window, ['main.ts']);
  const sel = window.locator('footer [data-statusbar-selection]');
  await window.locator('.cm-content').first().click();
  await window.keyboard.press('ControlOrMeta+ArrowUp');
  const widths = new Set<string>();
  for (let col = 1; col <= 9; col++) {
    await expect(sel).toHaveText(new RegExp(`(列 ${col}|Col ${col}|열 ${col})$`));
    widths.add(((await sel.evaluate((el) => el.getBoundingClientRect().width)) as number).toFixed(2));
    await window.keyboard.press('ArrowRight');
  }
  expect([...widths]).toHaveLength(1);
});
