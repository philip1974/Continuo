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
