// 多窗口与退出生命周期(第 134 轮 B 组;BDD: src/__tests__/dirty-close-confirm/ 「退出应用」、window-state-restore/ 第 1 条):
//   1. ⌘Q 确认期间收到 open-file:不立即开窗,取消后照常打开;退出继续时不开窗、应用真正退出(此前新窗口拦住 app.quit,
//      应用停在「有 Dock 图标、没有窗口」的半退出状态)。
//   2. 多窗未保存退出:获焦窗口先问,下一个框弹出前把其窗口提到前面获焦;取消后已回答的窗口不抢焦点地恢复。
//   3. 两个主窗口都全屏时退出:只有最后活动的窗口记为全屏,主动重启后它恢复全屏;普通再启动(第 175 轮)不恢复全屏,
//      按保存的普通矩形开(VSCode getNewWindowState:wasRestarted / window.restoreFullscreen 默认 false)。
//   4. 确认期间对同一文件夹的开窗请求(第 135 轮):连续两次只开一个窗口;请求的是已回答而隐藏的窗口的文件夹 → 取消后
//      聚焦恢复的那个窗口,不再开第二个(此前排队的是已分配好 seq 的建窗动作,出队不再去重)。
// 原生对话框换成记录桩(不弹真实对话框);open-file 用 app.emit 触发。只在 macOS 跑(open-file / 原生全屏空间 / sheet)。
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { waitForAppReady } from './helpers/app-ready';
import { explorerSidebar, openTreeItem } from './helpers/explorer';
import { expectOsFocus } from './helpers/os-focus';
import { readPersistedExplorer } from './helpers/persisted-explorer';

test.skip(process.platform !== 'darwin', 'macOS 专属');

const apps: ElectronApplication[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function workspace(file: string): string {
  const ws = tmp('qwl-ws-');
  writeFileSync(path.join(ws, file), 'const x = 1;\n');
  return ws;
}

async function launch(ud: string): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  return { app, win };
}

/** 窗口 id(按 renderer URL 里的 workspace 认)。 */
function windowIdOf(app: ElectronApplication, ws: string): Promise<number | undefined> {
  return app.evaluate(({ BrowserWindow }, root) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue;
      const url = new URL(w.webContents.getURL());
      if (url.searchParams.get('workspace') === root) return w.id;
    }
    return undefined;
  }, ws);
}

const mainWindowCount = (app: ElectronApplication): Promise<number> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length);

/** 以 ws 为 workspace 打开的窗口数(按 renderer URL 认)。 */
const windowsOf = (app: ElectronApplication, ws: string): Promise<number> =>
  app.evaluate(
    ({ BrowserWindow }, root) =>
      BrowserWindow.getAllWindows().filter(
        (w) => !w.isDestroyed() && new URL(w.webContents.getURL()).searchParams.get('workspace') === root,
      ).length,
    ws,
  );

const emitOpenFile = (app: ElectronApplication, ws: string): Promise<void> =>
  app.evaluate(({ app: a }, p) => {
    a.emit('open-file', { preventDefault() {} }, p);
  }, ws);

/** open-file 在新窗口打开 ws,等它就绪并显示其文件。 */
async function openFolderInNewWindow(app: ElectronApplication, ws: string, marker: string): Promise<Page> {
  const next = app.waitForEvent('window');
  await app.evaluate(({ app: a }, p) => a.emit('open-file', { preventDefault() {} }, p), ws);
  const page = await next;
  await waitForAppReady(page);
  await expect(explorerSidebar(page)).toContainText(marker, { timeout: 15_000 });
  return page;
}

/** 在该窗口打开 file 并改脏,等 main 收到脏态(macOS 关闭按钮的「未保存」圆点)。 */
async function makeDirty(app: ElectronApplication, page: Page, file: string, id: number): Promise<void> {
  await openTreeItem(page, file);
  const cm = page.locator('.cm-content');
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await page.keyboard.type(' // dirty');
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }, i) => BrowserWindow.fromId(i)?.isDocumentEdited() ?? false, id), {
      timeout: 10_000,
    })
    .toBe(true);
}

/**
 * 记录桩:每次 showMessageBox 记下挂在哪个窗口、那一刻该窗口是否获焦 / 可见,不立即应答;由 answerBox 逐个应答
 *(0 保存 / 1 不保存 / 2 取消,electron/main/dirty-close-confirm.ts)。
 */
function stubPendingDialogs(app: ElectronApplication): Promise<void> {
  return app.evaluate(({ dialog, BrowserWindow }) => {
    const g = globalThis as { __qwlBoxes?: { id: number; focused: boolean; visible: boolean }[]; __qwlAnswers?: ((r: number) => void)[] };
    g.__qwlBoxes = [];
    g.__qwlAnswers = [];
    dialog.showMessageBox = ((...args: unknown[]) => {
      const win = args[0] instanceof BrowserWindow ? args[0] : null;
      g.__qwlBoxes!.push({ id: win?.id ?? -1, focused: win?.isFocused() ?? false, visible: win?.isVisible() ?? false });
      return new Promise((resolve) => {
        g.__qwlAnswers!.push((response) => resolve({ response, checkboxChecked: false }));
      });
    }) as unknown as typeof dialog.showMessageBox;
  });
}

const boxes = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { __qwlBoxes?: { id: number; focused: boolean; visible: boolean }[] }).__qwlBoxes ?? []);

function answerBox(app: ElectronApplication, index: number, response: number): Promise<void> {
  return app.evaluate(
    (_e, [i, r]) => {
      (globalThis as { __qwlAnswers?: ((r: number) => void)[] }).__qwlAnswers![i]!(r);
    },
    [index, response] as const,
  );
}

test('⌘Q 确认期间收到 open-file:不立即开窗,取消后照常打开;退出继续则不开窗并真正退出', async () => {
  test.setTimeout(150_000);
  const ws1 = workspace('alpha.ts');
  const ws2 = workspace('beta.ts');
  const ws3 = workspace('gamma.ts');
  const ud = tmp('qwl-ud-');
  seedExplorerJson(ud, { root: ws1 });
  const { app, win } = await launch(ud);
  await expect(explorerSidebar(win)).toContainText('alpha.ts', { timeout: 15_000 });
  await makeDirty(app, win, 'alpha.ts', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id));

  await stubPendingDialogs(app);
  await app.evaluate(({ app: a }) => a.quit());
  await expect.poll(async () => (await boxes(app)).length, { timeout: 10_000 }).toBe(1);

  // 确认框打开期间拖文件夹到 Dock(open-file)→ 不开窗
  await app.evaluate(({ app: a }, p) => a.emit('open-file', { preventDefault() {} }, p), ws2);
  await win.waitForTimeout(1500);
  expect(await mainWindowCount(app)).toBe(1);

  // 取消退出 → 排队的 open-file 照常打开
  const next = app.waitForEvent('window');
  await answerBox(app, 0, 2);
  const w2 = await next;
  await waitForAppReady(w2);
  await expect(explorerSidebar(w2)).toContainText('beta.ts', { timeout: 15_000 });
  expect(await mainWindowCount(app)).toBe(2);

  // 再次退出,确认期间又来 open-file;选「不保存」→ 退出确定,该请求丢弃,应用真正退出
  const exited = new Promise<void>((resolve) => app.process().once('exit', () => resolve()));
  await app.evaluate(({ app: a }) => a.quit());
  await expect.poll(async () => (await boxes(app)).length, { timeout: 10_000 }).toBe(2);
  await app.evaluate(({ app: a }, p) => a.emit('open-file', { preventDefault() {} }, p), ws3);
  await win.waitForTimeout(500);
  await answerBox(app, 1, 1);
  apps.splice(apps.indexOf(app), 1);
  let timer: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([
    exited.then(() => 'exited' as const),
    new Promise<'stuck'>((resolve) => (timer = setTimeout(() => resolve('stuck'), 30_000))),
  ]);
  clearTimeout(timer);
  if (outcome === 'stuck') {
    // 半退出:新窗口拦住了 app.quit。只杀本用例启动的进程。
    app.process().kill('SIGKILL');
    await exited;
  }
  expect(outcome).toBe('exited');
});

test('多窗未保存退出:获焦窗口先问,下一个框弹出前把其窗口提到前面获焦;取消后已回答的窗口恢复但不抢焦点', async () => {
  test.setTimeout(150_000);
  const ws1 = workspace('alpha.ts');
  const ws2 = workspace('beta.ts');
  const ud = tmp('qwl-ud-');
  seedExplorerJson(ud, { root: ws1 });
  const { app, win } = await launch(ud);
  await expect(explorerSidebar(win)).toContainText('alpha.ts', { timeout: 15_000 });
  const id1 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id);
  await makeDirty(app, win, 'alpha.ts', id1);
  const w2 = await openFolderInNewWindow(app, ws2, 'beta.ts');
  const id2 = (await windowIdOf(app, ws2))!;
  await makeDirty(app, w2, 'beta.ts', id2);

  // 第二个窗口(后建、挡在第一个前面)获焦;按建窗顺序会先在被挡住的第一个窗口上弹框
  await app.evaluate(({ BrowserWindow }, i) => BrowserWindow.fromId(i)!.focus(), id2);
  const focusVerified = await expectOsFocus(app, () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.id ?? null),
    id2,
  );

  await stubPendingDialogs(app);
  await app.evaluate(({ app: a }) => a.quit());
  await expect.poll(async () => (await boxes(app)).length, { timeout: 10_000 }).toBe(1);
  if (focusVerified) expect((await boxes(app))[0]!.id).toBe(id2);
  const firstId = (await boxes(app))[0]!.id;
  const secondId = firstId === id1 ? id2 : id1;

  await answerBox(app, 0, 1); // 不保存 → 该窗口被冻结隐藏
  await expect.poll(async () => (await boxes(app)).length, { timeout: 10_000 }).toBe(2);
  const second = (await boxes(app))[1]!;
  expect(second.id).toBe(secondId);
  expect(second.visible).toBe(true);
  if (focusVerified) expect(second.focused).toBe(true);

  await answerBox(app, 1, 2); // 取消 → 退出中止
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }, i) => BrowserWindow.fromId(i)?.isVisible() ?? false, firstId), {
      timeout: 10_000,
    })
    .toBe(true);
  expect(await mainWindowCount(app)).toBe(2);
  if (focusVerified) {
    // 焦点留在按「取消」的窗口(此前 show 已回答的窗口把焦点抢走)
    await win.waitForTimeout(500);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.id ?? null)).toBe(secondId);
  }
});

test('⌘Q 确认期间对同一文件夹连续两次 open-file:取消后只开一个该文件夹的窗口', async () => {
  test.setTimeout(150_000);
  const ws1 = workspace('alpha.ts');
  const wsX = workspace('xray.ts');
  const ud = tmp('qwl-ud-');
  seedExplorerJson(ud, { root: ws1 });
  const { app, win } = await launch(ud);
  await expect(explorerSidebar(win)).toContainText('alpha.ts', { timeout: 15_000 });
  await makeDirty(app, win, 'alpha.ts', await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id));

  await stubPendingDialogs(app);
  await app.evaluate(({ app: a }) => a.quit());
  await expect.poll(async () => (await boxes(app)).length, { timeout: 10_000 }).toBe(1);
  await emitOpenFile(app, wsX);
  await emitOpenFile(app, wsX);
  await win.waitForTimeout(1000);
  expect(await mainWindowCount(app)).toBe(1);

  const next = app.waitForEvent('window');
  await answerBox(app, 0, 2); // 取消
  const opened = await next;
  await waitForAppReady(opened);
  await expect(explorerSidebar(opened)).toContainText('xray.ts', { timeout: 15_000 });
  await win.waitForTimeout(3000); // 给(修复前的)第二个排队请求留出建窗时间
  expect(await windowsOf(app, wsX)).toBe(1);
  expect(await mainWindowCount(app)).toBe(2);
});

test('⌘Q 确认期间打开已回答(隐藏)窗口的文件夹:取消后该窗口恢复并被聚焦,不再开同文件夹的新窗口', async () => {
  test.setTimeout(150_000);
  const ws1 = workspace('alpha.ts');
  const ws2 = workspace('beta.ts');
  const ud = tmp('qwl-ud-');
  seedExplorerJson(ud, { root: ws1 });
  const { app, win } = await launch(ud);
  await expect(explorerSidebar(win)).toContainText('alpha.ts', { timeout: 15_000 });
  const id1 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id);
  await makeDirty(app, win, 'alpha.ts', id1);
  const w2 = await openFolderInNewWindow(app, ws2, 'beta.ts');
  const id2 = (await windowIdOf(app, ws2))!;
  await makeDirty(app, w2, 'beta.ts', id2);

  await stubPendingDialogs(app);
  await app.evaluate(({ app: a }) => a.quit());
  await expect.poll(async () => (await boxes(app)).length, { timeout: 10_000 }).toBe(1);
  const firstId = (await boxes(app))[0]!.id;
  const answeredWs = firstId === id1 ? ws1 : ws2;
  await answerBox(app, 0, 1); // 不保存 → 该窗口被冻结隐藏
  await expect.poll(async () => (await boxes(app)).length, { timeout: 10_000 }).toBe(2);
  expect(await app.evaluate(({ BrowserWindow }, i) => BrowserWindow.fromId(i)!.isVisible(), firstId)).toBe(false);

  await emitOpenFile(app, answeredWs); // 打开隐藏窗口的文件夹
  await win.waitForTimeout(1000);
  await answerBox(app, 1, 2); // 取消 → 退出中止,已回答的窗口恢复
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }, i) => BrowserWindow.fromId(i)?.isVisible() ?? false, firstId), {
      timeout: 10_000,
    })
    .toBe(true);
  await win.waitForTimeout(3000); // 给(修复前的)排队建窗留出时间
  expect(await mainWindowCount(app)).toBe(2);
});

test('两个主窗口都全屏时退出:只有最后活动的窗口记为全屏,主动重启后它恢复全屏;普通再启动按普通矩形开', async () => {
  test.setTimeout(300_000);
  const ws1 = workspace('alpha.ts');
  const ws2 = workspace('beta.ts');
  const ud = tmp('qwl-ud-');
  seedExplorerJson(ud, { root: ws1 });
  const first = await launch(ud);
  await expect(explorerSidebar(first.win)).toContainText('alpha.ts', { timeout: 15_000 });
  await openFolderInNewWindow(first.app, ws2, 'beta.ts');
  // 主窗口 windowSeq(renderer URL 的 windowSeq 参数)→ 是否全屏
  const fullScreenBySeq = (app: ElectronApplication) =>
    app.evaluate(({ BrowserWindow }) => {
      const out: Record<string, boolean> = {};
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.isDestroyed()) continue;
        const seq = new URL(w.webContents.getURL()).searchParams.get('windowSeq');
        if (seq !== null) out[seq] = w.isFullScreen();
      }
      return out;
    });
  const seqs = Object.keys(await fullScreenBySeq(first.app));
  expect(seqs).toHaveLength(2);
  // 逐个进全屏(macOS 全屏过渡期间的请求会被忽略 → 等前一个进完)
  for (const seq of seqs) {
    await first.app.evaluate(({ BrowserWindow }, s) => {
      BrowserWindow.getAllWindows()
        .find((x) => !x.isDestroyed() && new URL(x.webContents.getURL()).searchParams.get('windowSeq') === s)!
        .setFullScreen(true);
    }, seq);
    await expect.poll(async () => (await fullScreenBySeq(first.app))[seq], { timeout: 15_000 }).toBe(true);
    await first.win.waitForTimeout(1000);
  }

  apps.splice(apps.indexOf(first.app), 1);
  await first.app.close();
  const saved = readPersistedExplorer(ud) as {
    windows: { windowSeq: number; windowState?: { isFullScreen?: boolean } }[];
    openWindowSeqs?: number[];
  };
  const lastActive = saved.openWindowSeqs?.at(-1);
  expect(saved.openWindowSeqs?.map(String).sort()).toEqual([...seqs].sort());
  const fullScreenSaved = Object.fromEntries(
    seqs.map((s) => [s, saved.windows.find((w) => String(w.windowSeq) === s)?.windowState?.isFullScreen]),
  );
  // 同一显示器只有最后活动的窗口记为全屏(此前两个都记全屏,重启只有先建的首窗进得了全屏)
  expect(fullScreenSaved).toEqual(Object.fromEntries(seqs.map((s) => [s, s === String(lastActive)])));

  // 主动重启(插件安装后「立即重启」写下的重启标记,VSCode wasRestarted):最后活动的窗口恢复全屏(另一个窗口先建或后建,
  // 全屏请求被过渡期忽略时重试);标记读后即清除
  writeFileSync(path.join(ud, 'relaunch.marker'), '');
  const second = await launch(ud);
  await expect.poll(async () => Object.keys(await fullScreenBySeq(second.app)).length, { timeout: 20_000 }).toBe(2);
  await expect.poll(async () => (await fullScreenBySeq(second.app))[String(lastActive)], { timeout: 20_000 }).toBe(true);
  expect(await fullScreenBySeq(second.app)).toEqual(fullScreenSaved);
  expect(existsSync(path.join(ud, 'relaunch.marker'))).toBe(false);
  apps.splice(apps.indexOf(second.app), 1);
  await second.app.close();

  // 普通启动(⌘Q 后再打开):上次会话的全屏不恢复,都按保存的普通矩形开(VSCode getNewWindowState,window.restoreFullscreen
  // 默认 false)
  const again = readPersistedExplorer(ud) as {
    windows: { windowSeq: number; windowState?: { bounds?: unknown; isFullScreen?: boolean } }[];
  };
  expect(again.windows.some((w) => seqs.includes(String(w.windowSeq)) && w.windowState?.isFullScreen)).toBe(true);
  const savedBounds = Object.fromEntries(
    seqs.map((s) => [s, again.windows.find((w) => String(w.windowSeq) === s)?.windowState?.bounds]),
  );
  const boundsBySeq = (app: ElectronApplication) =>
    app.evaluate(({ BrowserWindow }) => {
      const out: Record<string, unknown> = {};
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.isDestroyed()) continue;
        const seq = new URL(w.webContents.getURL()).searchParams.get('windowSeq');
        if (seq !== null) out[seq] = w.getBounds();
      }
      return out;
    });
  const third = await launch(ud);
  await expect.poll(async () => Object.keys(await fullScreenBySeq(third.app)).length, { timeout: 20_000 }).toBe(2);
  await third.win.waitForTimeout(3000); // 给(修复前的)全屏请求与重试留出时间
  expect(await fullScreenBySeq(third.app)).toEqual(Object.fromEntries(seqs.map((s) => [s, false])));
  expect(await boundsBySeq(third.app)).toEqual(savedBounds);
});
