// 搜索编辑器(BDD: src/__tests__/search-editor/ 6):搜索进行中清空查询 / 改成非法正则 / 展开详细信息后,进度条与结果区
// aria-busy 消失(VSCode doRunSearch 先 cancelSearch 再判断查询;进度在 finally 停止)。灾难回溯正则 `(a+)+b` 让真实 main 搜索
// worker 长时间不结束,保证三种操作都发生在搜索进行中。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForTestHooks } from './helpers/app-ready';

const SE = '[data-search-editor]';
const QUERY = /^(搜索|Search|검색)$/;
const REGEX = /^(使用正则表达式|Use Regular Expression|정규식 사용)/;
const DETAILS = /^(切换搜索详细信息|Toggle Search Details|검색 세부 정보 설정\/해제)$/;
const NEW_EDITOR = /^(打开新的搜索编辑器|Open New Search Editor|새 검색 편집기 열기)$/;

async function expectBusy(win: Page, busy: boolean): Promise<void> {
  const se = win.locator(SE);
  if (busy) {
    await expect(se.getByRole('progressbar')).toBeVisible({ timeout: 10_000 });
    await expect(se.locator('[aria-busy="true"]')).toHaveCount(1);
  } else {
    await expect(se.getByRole('progressbar')).toHaveCount(0, { timeout: 5_000 });
    await expect(se.locator('[aria-busy="true"]')).toHaveCount(0);
  }
}

test('搜索进行中清空查询 / 改成非法正则 / 展开详细信息 → 进度条与 aria-busy 消失', async () => {
  test.setTimeout(150_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui606-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui606-ws-'));
  // 一行 27 个 a、没有 b:`(a+)+b` 指数回溯,单次搜索约数秒(本机 26 个约 3.5s)—— 足够在进行中操作,又会自行结束
  writeFileSync(path.join(ws, 'slow.txt'), `${'a'.repeat(27)}\n`);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await waitForTestHooks(win);
    await win.keyboard.press('ControlOrMeta+Shift+KeyF');
    await win.locator('[data-testid=search-panel]').getByRole('button', { name: NEW_EDITOR }).click();
    const se = win.locator(SE);
    const query = se.getByRole('textbox', { name: QUERY });
    await expect(query).toBeVisible({ timeout: 10_000 });
    await se.getByRole('button', { name: REGEX }).click();

    // 清空查询
    await query.fill('(a+)+b');
    await query.press('Enter');
    await expectBusy(win, true);
    await query.fill('');
    await expectBusy(win, false);

    // 改成非法正则
    await query.fill('(a+)+b');
    await query.press('Enter');
    await expectBusy(win, true);
    await query.fill('(a+)+b(');
    await expectBusy(win, false);

    // 展开详细信息(配置变了:在途搜索自行结束时结果丢弃,忙碌状态随之停止)
    await query.fill('(a+)+b');
    await query.press('Enter');
    await expectBusy(win, true);
    await se.getByRole('button', { name: DETAILS }).click();
    await expect(se.getByRole('progressbar')).toHaveCount(0, { timeout: 60_000 });
    await expect(se.locator('[aria-busy="true"]')).toHaveCount(0);
  } finally {
    await closeDiscardingUnsaved(app);
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});
