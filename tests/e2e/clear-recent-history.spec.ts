// 清除最近打开 / 命令历史(VSCode workbench.action.clearRecentFiles / clearCommandHistory):先确认,确认后「打开最近」为空、
// 盘上 explorer.json 的 recentRoots 清空、Quick Open 最近文件与最近命令的存储键删除。BDD: src/__tests__/clear-recent-history/
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { explorerSidebar } from './helpers/explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';

const CLEAR_RECENT = /^(Clear Recently Opened…|清除最近打开…|최근에 연 항목 지우기…)$/;
const CLEAR = /^(Clear|清除|지우기)$/;
const CANCEL = /^(Cancel|取消|취소)$/;
const stored = (win: Page, key: string) => win.evaluate((k) => localStorage.getItem(k), key);
const run = (win: Page, id: string) => win.evaluate((c) => globalThis.__continuoTest!.executeCommand(c), id);

test('「打开最近」底部清除最近打开(确认后才清)、命令面板清除命令历史', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui216-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui216-ws-'));
  const other = mkdtempSync(path.join(tmpdir(), 'ui216-other-'));
  try {
    writeFileSync(path.join(ws, 'note.txt'), 'hello\n');
    seedExplorerJson(ud, { root: ws, recentRoots: [ws, other] });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await waitForAppReady(win);
      await waitForTestHooks(win);
      await expect(explorerSidebar(win)).toContainText('note.txt', { timeout: 15_000 });
      // 打开一个文件(记入 Quick Open 最近文件);最近命令直接写入存储(命令面板执行命令时记的同一个键)
      await explorerSidebar(win).getByText('note.txt').click();
      await expect(win.locator('.cm-content')).toContainText('hello', { timeout: 10_000 });
      await expect.poll(() => stored(win, 'continuo:quick-open:recent')).not.toBeNull();
      await win.evaluate(() =>
        localStorage.setItem('continuo:command-palette:recent', JSON.stringify([{ id: 'workbench.action.showCommands', ts: Date.now() }])),
      );

      // 打开最近 → 底部「清除最近打开…」→ 先取消:列表照旧
      expect(await run(win, 'workbench.action.openRecent')).toBe(true);
      await expect(win.getByRole('option')).toHaveCount(1, { timeout: 5_000 });
      await win.getByRole('button', { name: CLEAR_RECENT }).click();
      await win.getByRole('button', { name: CANCEL }).click();
      expect(await run(win, 'workbench.action.openRecent')).toBe(true);
      await expect(win.getByRole('option')).toHaveCount(1);
      // 再清,确认
      await win.getByRole('button', { name: CLEAR_RECENT }).click();
      await win.getByRole('button', { name: CLEAR }).click();
      expect(await run(win, 'workbench.action.openRecent')).toBe(true);
      await expect(win.getByRole('option')).toHaveCount(0);
      await win.keyboard.press('Escape');
      await expect
        .poll(() => (JSON.parse(readFileSync(path.join(ud, 'explorer.json'), 'utf8')) as { workspace: { recentRoots: string[] } }).workspace.recentRoots)
        .toEqual([]);
      expect(await stored(win, 'continuo:quick-open:recent')).toBeNull();
      expect(await stored(win, 'continuo:command-palette:recent')).not.toBeNull();

      // 命令面板执行「清除命令历史记录」→ 确认 → 最近命令清空
      expect(await run(win, 'workbench.action.clearCommandHistory')).toBe(true);
      await win.getByRole('button', { name: CLEAR }).click();
      await expect.poll(() => stored(win, 'continuo:command-palette:recent')).toBeNull();
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    for (const d of [ud, ws, other]) rmSync(d, { recursive: true, force: true });
  }
});
