// e2e 不在用户系统剪贴板里留下测试数据:CONTINUO_E2E 下主进程启动时快照剪贴板、退出时被改过就写回。
// 守护:启动 → 读剪贴板 → 主进程写 + 原生 ⌘C 写入随机内容 → 关闭 → 再启动读回,与启动前一致。
// BDD: src/__tests__/e2e-clipboard-guard/
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { captureMainProcessLog, closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';

/** 剪贴板全部条目的 类型 → 内容(Blob 转 base64)。 */
const read = (app: ElectronApplication) =>
  app.evaluate(async ({ clipboard }) => {
    const out: Record<string, string>[] = [];
    for (const item of await clipboard.read()) {
      const entry: Record<string, string> = {};
      for (const type of item.types) {
        const v = await item.getType(type).catch(() => undefined);
        entry[type] = v instanceof Blob ? Buffer.from(await v.arrayBuffer()).toString('base64') : JSON.stringify(v);
      }
      out.push(entry);
    }
    return out;
  });

test('e2e 改写系统剪贴板(主进程写 + 原生 ⌘C)后退出:剪贴板回到启动前', async () => {
  const testInfo = test.info();
  test.setTimeout(90_000);
  const dirs = [mkdtempSync(path.join(tmpdir(), 'continuo-e2e-clip-a-')), mkdtempSync(path.join(tmpdir(), 'continuo-e2e-clip-b-'))];
  try {
    const a = await launchContinuo(dirs[0]!);
    captureMainProcessLog(a, testInfo.outputDir);
    const before = await read(a);
    const sentinel = `e2e-clipboard-${Date.now()}-${Math.random()}`;
    const win = await a.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await a.evaluate(
      ({ clipboard, ClipboardItem }, s) => clipboard.write([new ClipboardItem({ 'text/plain': `${s}-main`, 'text/html': `<b>${s}</b>` })]),
      sentinel,
    );
    expect(await a.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${sentinel}-main`);
    await win.evaluate((s) => {
      const ta = document.createElement('textarea');
      ta.id = 'e2e-clip-src';
      ta.value = `${s}-native`;
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
    }, sentinel);
    await win.keyboard.press('ControlOrMeta+KeyC');
    await expect.poll(() => a.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${sentinel}-native`);
    await closeDiscardingUnsaved(a);

    const b = await launchContinuo(dirs[1]!);
    captureMainProcessLog(b, testInfo.outputDir);
    try {
      await (await b.firstWindow()).waitForLoadState('domcontentloaded');
      expect(await read(b)).toEqual(before);
    } finally {
      await closeDiscardingUnsaved(b);
    }
  } finally {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
});
