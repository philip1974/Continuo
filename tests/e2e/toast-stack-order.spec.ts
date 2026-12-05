// 通知 toast 的堆叠顺序、键盘聚焦与自动消失(第 303 轮,BDD: src/__tests__/unified-toast-notification/ T21 / T21e、
// README「键盘聚焦通知」):
// 1. 聚焦通知落在整条 toast 上,读屏名称含等级与正文(VSCode withSeverityPrefix("{0}, notification")),不只是「关闭」;
// 2. 新通知出现在最上方,贴状态栏的旧通知位置不动(VSCode insertBefore(firstToast));
// 3. ↑ / ↓ 到头停住,不循环(VSCode focusNext / focusPrevious);
// 4. 带按钮的 warning 按时自动消失,带按钮的 error 常驻(VSCode NotificationViewItem.sticky)。
import { rename, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openTreeItem } from './helpers/explorer';
import { openWorkspaceFile } from './helpers/editor';

/** 打开一个二进制文件 → 一条错误 toast(正文含文件名,各条不同、不合并)。 */
async function openBinary(window: Page, workspaceRoot: string, name: string): Promise<void> {
  writeFileSync(path.join(workspaceRoot, name), Buffer.from([0, 1, 2, 0xff, 0xfe, 0, 0x80, 0x81]));
  await openTreeItem(window, name);
  await expect(window.locator('.toast[data-level="error"]', { hasText: name })).toHaveCount(1, { timeout: 10_000 });
}

/** 获焦元素在 Chromium 无障碍树里的 role / 名称(CDP,读屏实际拿到的)。 */
async function focusedAx(window: Page): Promise<{ role: string; name: string }> {
  const cdp = await window.context().newCDPSession(window);
  try {
    await cdp.send('Accessibility.enable');
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.activeElement' });
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { objectId: result.objectId!, fetchRelatives: false });
    const node = nodes[0]!;
    return { role: String(node.role?.value ?? ''), name: String(node.name?.value ?? '') };
  } finally {
    await cdp.detach();
  }
}

/** 计时只在应用窗口有系统焦点时到期(VSCode hostService.hasFocus 同):测试机上窗口未必在前台,桩成有焦点;鼠标移开不悬停暂停。 */
async function letToastsExpire(window: Page): Promise<void> {
  await window.evaluate(() => {
    document.hasFocus = () => true;
  });
  await window.mouse.move(1, 1);
}

test('新通知在最上方、旧通知不动;聚焦通知念「等级: 正文, 通知」;↑ / ↓ 到头不循环;Tab 进入按钮', async ({
  window,
  workspaceRoot,
}) => {
  const a = 'older-binary-a.dat';
  const b = 'newer-binary-b.dat';
  await openBinary(window, workspaceRoot, a);
  const toastA = window.locator('.toast', { hasText: a });
  const before = (await toastA.boundingBox())!;
  await openBinary(window, workspaceRoot, b);
  const toastB = window.locator('.toast', { hasText: b });
  await expect.poll(async () => (await toastB.boundingBox())?.y ?? 0).toBeGreaterThan(0);
  const after = (await toastA.boundingBox())!;
  const boxB = (await toastB.boundingBox())!;
  expect(Math.abs(after.y - before.y)).toBeLessThan(0.5);
  expect(boxB.y + boxB.height).toBeLessThanOrEqual(after.y);

  // 聚焦通知 → 最新(最上方)整条 toast,读屏名称带等级前缀与正文
  await window.evaluate(() => globalThis.__continuoTest!.executeCommand('notifications.focusToasts'));
  await expect(toastB).toBeFocused();
  const ax = await focusedAx(window);
  expect(ax.role).toBe('group');
  expect(ax.name).toMatch(/^(Error: |错误：|오류: ).*newer-binary-b\.dat.*(, notification|，通知|, 알림)$/);
  // 获焦的 toast 有可见焦点环(等级色;命令由测试钩子执行、之前最后一次交互是鼠标点击,也要画出)
  const ring = await toastB.evaluate((el) => {
    const probe = document.createElement('span');
    el.appendChild(probe);
    probe.style.color = 'var(--md-error)';
    const level = getComputedStyle(probe).color;
    probe.remove();
    const cs = getComputedStyle(el);
    return { style: cs.outlineStyle, width: cs.outlineWidth, levelColor: cs.outlineColor === level };
  });
  expect(ring).toEqual({ style: 'solid', width: '2px', levelColor: true });

  // ↓ 往下(更旧)、到最下一条再 ↓ 不动;↑ 回到最上、再 ↑ 不动
  await window.keyboard.press('ArrowDown');
  await expect(toastA).toBeFocused();
  await window.keyboard.press('ArrowDown');
  await expect(toastA).toBeFocused();
  await window.keyboard.press('ArrowUp');
  await expect(toastB).toBeFocused();
  await window.keyboard.press('ArrowUp');
  await expect(toastB).toBeFocused();

  // Tab 从整条 toast 进入它的按钮
  await window.keyboard.press('Tab');
  await expect(toastB.locator('.toast__dismiss')).toBeFocused();
});

test('带按钮的 warning(通过编码重新打开)按时自动消失', async ({ window, workspaceRoot }) => {
  await openWorkspaceFile(window, ['src', 'b.ts']);
  await expect(window.locator('.cm-content').first()).toContainText('export const b = 2;');
  writeFileSync(path.join(workspaceRoot, 'src/b.ts'), iconv.encode('const 中文 = 1;\n', 'gbk'));
  const notice = window.locator('.toast[data-level="warning"]', { hasText: 'b.ts' });
  await expect(notice.getByRole('button', { name: /^(Reopen with Encoding|通过编码重新打开|인코딩하여 다시 열기)$/ })).toBeVisible({
    timeout: 10_000,
  });
  await letToastsExpire(window);
  // warning 12s(VSCode PURGE_TIMEOUT)
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
});

test('带按钮的 error(保存失败:另存为… / 重试)常驻,超过 error 时长仍在', async ({ window, workspaceRoot }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('\n// sticky');
  // 父路径变成普通文件 → 保存失败(带「另存为… / 重试」)
  await rename(path.join(workspaceRoot, 'src'), path.join(workspaceRoot, 'src-moved'));
  await writeFile(path.join(workspaceRoot, 'src'), '');
  await editor.click();
  await window.keyboard.press('ControlOrMeta+s');
  const retry = window.locator('.toast[data-level="error"]').getByRole('button', { name: /^(Retry|重试|다시 시도)$/ });
  await expect(retry).toBeVisible({ timeout: 10_000 });
  await letToastsExpire(window);
  // error 15s 后仍在
  await window.waitForTimeout(17_000);
  await expect(retry).toBeVisible();
});
