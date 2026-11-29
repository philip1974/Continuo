// tab 挪到别的组后强调条归新组;popout 子窗里关 tab 不误删仍挂着的强调条共享布局条目(BDD:shared-tab「动画 layoutId」、
// long-session-accumulation 第 2 条)。逐帧采样强调条的 transform:motion 共享布局动画进行中才有非 none 的 transform。
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { waitForTestHooks } from './helpers/app-ready';
import { DOCK_POPOUT } from './helpers/editor';

const IND = '[role=tab] > span.bg-accent';

/** 开始逐帧记录强调条带 transform 的帧数。 */
function startProbe(page: Page): Promise<void> {
  return page.evaluate((sel) => {
    const w = window as unknown as { __indFrames: number; __indRun: boolean };
    w.__indFrames = 0;
    w.__indRun = true;
    const loop = (): void => {
      if (!w.__indRun) return;
      for (const el of document.querySelectorAll<HTMLElement>(sel)) {
        const tr = el.style.transform;
        if (tr && tr !== 'none') {
          w.__indFrames += 1;
          break;
        }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }, IND);
}

function stopProbe(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as { __indFrames: number; __indRun: boolean };
    w.__indRun = false;
    return w.__indFrames;
  });
}

/** 点 tab 标题,采样其后 700ms 内强调条有动画的帧数。 */
async function clickAndCount(page: Page, panelId: string): Promise<number> {
  await startProbe(page);
  await page.locator(`[role=tab][data-panel-id="${panelId}"] > span[id]`).click();
  await page.waitForTimeout(700);
  return stopProbe(page);
}

const terminalIds = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role=tab][data-panel-id^="terminal-"]')].map((e) => e.getAttribute('data-panel-id')!),
  );

interface TabProps {
  api: { group: { id: string }; close: () => void };
  containerApi: {
    getPanel: (id: string) => { group: unknown; api: { moveTo: (o: { group: unknown; position: 'center' }) => void } };
  };
}
type ProbeWindow = Window & { __tabProps: (id: string) => TabProps };

/** 页面里装上「按面板 id 沿 React fiber 取 tab 的 dockview props(api / containerApi)」。 */
function installTabProps(page: Page): Promise<void> {
  return page.evaluate(() => {
    (window as unknown as ProbeWindow).__tabProps = (id) => {
      const el = document.querySelector(`[role=tab][data-panel-id="${id}"]`) as unknown as Record<string, unknown>;
      const k = Object.keys(el).find((key) => key.startsWith('__reactFiber$'))!;
      let f = el[k] as { memoizedProps?: Partial<TabProps>; return: unknown } | null;
      while (f && !f.memoizedProps?.containerApi) f = f.return as typeof f;
      return f!.memoizedProps as TabProps;
    };
  });
}

/** 页面内强调条所在 motion 根的 sharedNodes 是否有该组的条目(沿 fiber 找强调条的投影节点)。 */
function indicatorStackExists(page: Page): Promise<{ layoutId: string; exists: boolean } | null> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const k = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))!;
    let f = (el as unknown as Record<string, { return: unknown; memoizedState: unknown }>)[k] as
      | { return: unknown; memoizedState: { memoizedState: unknown; next: unknown } | null }
      | null;
    for (let d = 0; f && d < 12; d++, f = f.return as typeof f) {
      let h = f.memoizedState;
      for (let j = 0; h && j < 40; j++, h = h.next as typeof h) {
        const v = h.memoizedState as { current?: { projection?: { options: { layoutId: string }; root: { sharedNodes: Map<string, unknown> } } } } | null;
        const p = v && typeof v === 'object' && 'current' in v ? v.current?.projection : undefined;
        if (p) return { layoutId: p.options.layoutId, exists: p.root.sharedNodes.has(p.options.layoutId) };
      }
    }
    return null;
  }, IND);
}

async function dragTabIntoGroupOf(page: Page, panelId: string, targetPanelId: string): Promise<void> {
  const target = page
    .locator('.dv-groupview')
    .filter({ has: page.locator(`[role=tab][data-panel-id="${targetPanelId}"]`) })
    .locator('.dv-content-container');
  const box = (await target.boundingBox())!;
  await page
    .locator('.dv-tab')
    .filter({ has: page.locator(`[role=tab][data-panel-id="${panelId}"]`) })
    .dragTo(target, { targetPosition: { x: box.width / 2, y: box.height / 2 } });
  await page.waitForTimeout(800);
}

const groupOf = (page: Page, panelId: string): Promise<string> =>
  page.evaluate((id) => String((window as unknown as ProbeWindow).__tabProps(id).api.group.id), panelId);

test('tab 拖到别的组:新组里第一次切 tab 照常滑动;回原组点剩下的 tab 强调条不跨组飞', async ({ window }) => {
  test.setTimeout(120_000);
  await waitForTestHooks(window);
  for (let i = 0; i < 4; i++) {
    expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
    await expect.poll(async () => (await terminalIds(window)).length, { timeout: 15_000 }).toBe(i + 1);
    await window.waitForTimeout(600);
  }
  const [t1, t2, t3, t4] = await terminalIds(window);
  await installTabProps(window);
  // t3、t4 拖进 t2 的组(G2),组内来回切一下
  await dragTabIntoGroupOf(window, t3!, t2!);
  await dragTabIntoGroupOf(window, t4!, t2!);
  const g1 = await groupOf(window, t1!);
  const g2 = await groupOf(window, t2!);
  expect(g1).not.toBe(g2);
  expect([await groupOf(window, t3!), await groupOf(window, t4!)]).toEqual([g2, g2]);
  for (const id of [t3!, t4!, t2!]) await clickAndCount(window, id);

  // ① 活动的 t2 拖进 G1,再在 G1 里切到 t1:组内切换滑动(修复前 t2 的强调条还登记在 G2 → 第一次切换不滑动)
  await dragTabIntoGroupOf(window, t2!, t1!);
  expect(await groupOf(window, t2!)).toBe(g1);
  await clickAndCount(window, t2!);
  expect((await indicatorStackExists(window))?.layoutId).toBe(`tab-indicator-${g1}`);
  expect(await clickAndCount(window, t1!)).toBeGreaterThan(5);

  // ② 回 G2 激活 t3,拖进 G1 并点它;再回 G2 点剩下的 t4:跨组激活,强调条不动画(修复前从 G1 的 t3 处飞过来 ~50 帧)
  await clickAndCount(window, t3!);
  await dragTabIntoGroupOf(window, t3!, t1!);
  expect(await groupOf(window, t3!)).toBe(g1);
  await clickAndCount(window, t3!);
  expect(await clickAndCount(window, t4!)).toBe(0);
  expect((await indicatorStackExists(window))?.layoutId).toBe(`tab-indicator-${g2}`);
});

test('popout 子窗:关掉组里一个非活动 tab 后,组内切 tab 强调条仍滑动(共享布局条目未被误删)', async ({ electronApp, window }) => {
  test.setTimeout(90_000);
  await waitForTestHooks(window);
  for (let i = 0; i < 3; i++) {
    expect(await window.evaluate(() => globalThis.__continuoTest!.executeCommand('terminal.new'))).toBe(true);
    await expect.poll(async () => (await terminalIds(window)).length, { timeout: 15_000 }).toBe(i + 1);
    await window.waitForTimeout(600);
  }
  const [t1, t2, t3] = await terminalIds(window);
  await installTabProps(window);
  await window.locator(`[role=tab][data-panel-id="${t1}"] > span[id]`).click();
  const group = window.locator('.dv-groupview', { has: window.locator(`[role=tab][data-panel-id="${t1}"]`) });
  await group.getByRole('button', { name: DOCK_POPOUT }).click();
  await expect.poll(() => electronApp.windows().length).toBeGreaterThan(1);
  const child = electronApp.windows().find((w) => w !== window)!;
  await child.waitForLoadState('domcontentloaded');
  await expect(child.locator(`[role=tab][data-panel-id="${t1}"]`)).toHaveCount(1, { timeout: 10_000 });

  // 经 dockview api 把 t2、t3 挪进子窗的组(跨窗口拖拽无法用指针模拟);此时 dockview 在子窗文档里新建 tab,元素属子窗 realm
  for (const id of [t2!, t3!]) {
    await window.evaluate(
      ([id, t1]) => {
        const dock = (window as unknown as ProbeWindow).__tabProps(id).containerApi;
        dock.getPanel(id).api.moveTo({ group: dock.getPanel(t1).group, position: 'center' });
      },
      [id, t1!] as const,
    );
    await expect(child.locator(`[role=tab][data-panel-id="${id}"]`)).toHaveCount(1, { timeout: 10_000 });
    await child.waitForTimeout(600);
  }
  await child.bringToFront();
  for (const id of [t1!, t2!]) await clickAndCount(child, id);
  // 关掉非活动的 t3,等延迟清理(1s)跑完
  await installTabProps(child);
  await child.evaluate((id) => (window as unknown as ProbeWindow).__tabProps(id).api.close(), t3!);
  await expect(child.locator(`[role=tab][data-panel-id="${t3}"]`)).toHaveCount(0, { timeout: 10_000 });
  await child.waitForTimeout(1600);
  // 活动 t2 的强调条条目仍在(修复前子窗 realm 的元素被当成已卸载 → 条目删掉,下一次切 tab 不滑动)
  expect(await indicatorStackExists(child)).toMatchObject({ exists: true });
  expect(await clickAndCount(child, t1!)).toBeGreaterThan(5);
  expect(await clickAndCount(child, t2!)).toBeGreaterThan(5);
});
