// e2e 编辑器性能对比:同一视图里切换某个设置的开 / 关,页内计时滚动 / 移动光标 / 输入(BDD: src/__tests__/editor-indent-guides/、
// src/__tests__/editor-occurrences-highlight/)。
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { openWorkspaceFile } from './editor';
import { waitForTestHooks } from './app-ready';

interface Timing {
  scroll: number;
  cursor: number;
  type: number;
}

/** 页内计时:滚动 20 次(各等两帧)/ 移动光标 200 次 / 输入 100 个字符(各一次 dispatch,DOM 同步更新)。 */
function measure(window: Page, horizontal: boolean): Promise<Timing> {
  return window.locator('.cm-content').first().evaluate(async (content, horiz) => {
    type View = {
      state: { doc: { length: number; lines: number; line(n: number): { from: number; to: number } }; selection: { main: { head: number } } };
      dispatch(tr: unknown): void;
      scrollDOM: HTMLElement;
    };
    const view = (content as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
    const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const s = view.scrollDOM;
    let t = performance.now();
    for (let i = 1; i <= 20; i++) {
      if (horiz) s.scrollLeft = ((s.scrollWidth - s.clientWidth) * i) / 20;
      else s.scrollTop = ((s.scrollHeight - s.clientHeight) * i) / 20;
      await frames();
    }
    const scroll = performance.now() - t;
    // 回到中部附近定光标
    if (horiz) s.scrollLeft = (s.scrollWidth - s.clientWidth) / 2;
    else s.scrollTop = (s.scrollHeight - s.clientHeight) / 2;
    await frames();
    const mid = horiz ? Math.floor(view.state.doc.length / 2) : view.state.doc.line(Math.floor(view.state.doc.lines / 2)).to;
    view.dispatch({ selection: { anchor: mid }, scrollIntoView: true });
    await frames();
    t = performance.now();
    for (let i = 0; i < 200; i++) {
      const head = view.state.selection.main.head;
      const next = horiz ? head + 1 : Math.min(view.state.doc.length, head + 17);
      view.dispatch({ selection: { anchor: next } });
    }
    await frames();
    const cursor = performance.now() - t;
    t = performance.now();
    for (let i = 0; i < 100; i++) {
      const head = view.state.selection.main.head;
      view.dispatch({ changes: { from: head, insert: 'x' }, selection: { anchor: head + 1 } });
    }
    await frames();
    const type = performance.now() - t;
    return { scroll, cursor, type };
  }, horizontal);
}

const OPS = { scroll: 20, cursor: 200, type: 100 } as const;
// 每次操作多出的耗时:滚动一步(两帧)< 8ms、移动光标 / 输入一次 < 3ms(远小于一帧 16ms,按住方向键 / 连续输入不掉帧)
const BUDGET = { scroll: 8, cursor: 3, type: 3 } as const;
const KEYS = ['scroll', 'cursor', 'type'] as const;
// 先测 3 轮;有一项差值中位数未明显低于预算(≥ 预算一半,含超预算与接近预算两侧)就每次补 2 轮,最多 7 轮(轮数保持奇数,
// 中位数是实测的某一轮)。高负载下单次测量可整体偏移数百 ms(第 124 轮批内见过 min.js 输入 on=2679ms / off=2139ms,
// 即 5.4ms/次;同文件单独重跑三次为 −3.0~−0.4ms/次):单轮 on 变慢不会判失败;单轮 off 变慢也不会把真实回归拉到预算内
//(2 轮时中位数即平均,一轮 off 慢 8ms/次就能把 4ms/次的回归抵成 0)。按先测顺序分两组各取中位数(见 compareSettingCost),
// 7 轮时两组(4 / 3 轮)各容得下一轮任一方向的偶发偏移;轮数少时偶发偏移会触发补测。
const MIN_ROUNDS = 3;
const MAX_ROUNDS = 7;
const DECIDED_BELOW = 0.5;

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * 打开 file,在同一视图里交替把设置 id 设成 on / off 成对测量(先预热一轮),按每轮 on − off 的差值比较每次操作多出的耗时
 *(同一轮里 on / off 相邻,负载缓慢漂移在差值里抵消)。
 * 每轮交替先测哪一侧(偶数轮先 on、奇数轮先 off):固定先 on 后 off 时,一轮里后测的一侧系统性占便宜 / 吃亏(切换设置后的重排、
 * GC、缓存落在同一侧;第 126 轮见过 min.js 滚动差值 4 次里 3 次在 −8.6~−14ms/次),足以掩盖同幅回归。两种顺序各取差值中位数
 * 再平均,顺序偏差 b 在 (d + b) 与 (d − b) 之间抵消;各组内中位数不受少数轮尖峰影响。
 * 鉴别力:预算不变;真实回归(如每次输入都重扫整行)在两种顺序下都超出预算,平均后仍超出,照样失败。
 * 结果(含两种顺序的轮数)打到日志与用例注释。
 */
export async function compareSettingCost(
  window: Page,
  file: string,
  horizontal: boolean,
  id: string,
  onValue: string | boolean,
  offValue: string | boolean,
): Promise<void> {
  await openWorkspaceFile(window, [file]);
  await expect(window.locator('.cm-content').first()).toBeVisible({ timeout: 30_000 });
  await window.locator('.cm-content').first().click();
  await waitForTestHooks(window);
  const set = (v: string | boolean) =>
    window.evaluate(([key, value]) => globalThis.__continuoTest!.setSettingValue(key as string, value as string | boolean), [id, v] as const);
  // 预热一轮,再成对交替测量
  await measure(window, horizontal);
  const on: Timing[] = [];
  const off: Timing[] = [];
  // 第 i 轮先测 on ⇔ i 为偶数。
  const diffsOfOrder = (k: keyof Timing, onFirst: boolean) =>
    on.flatMap((x, i) => ((i % 2 === 0) === onFirst ? [x[k] - off[i]![k]] : []));
  const extraPerOp = (k: keyof Timing) => (median(diffsOfOrder(k, true)) + median(diffsOfOrder(k, false))) / 2 / OPS[k];
  const clearlyWithinBudget = () => KEYS.every((k) => extraPerOp(k) < BUDGET[k] * DECIDED_BELOW);
  while (on.length < MIN_ROUNDS || (on.length < MAX_ROUNDS && !clearlyWithinBudget())) {
    const batch = on.length < MIN_ROUNDS ? MIN_ROUNDS : 2;
    for (let i = 0; i < batch; i++) {
      const onFirst = on.length % 2 === 0;
      await set(onFirst ? onValue : offValue);
      const first = await measure(window, horizontal);
      await set(onFirst ? offValue : onValue);
      const second = await measure(window, horizontal);
      on.push(onFirst ? first : second);
      off.push(onFirst ? second : first);
    }
  }
  const med = (xs: Timing[], k: keyof Timing) => median(xs.map((x) => x[k]));
  const report = KEYS.map(
    (k) => `${k} on=${med(on, k).toFixed(1)}ms off=${med(off, k).toFixed(1)}ms extra=${extraPerOp(k).toFixed(2)}ms/op`,
  );
  const onFirstRounds = Math.ceil(on.length / 2);
  const line = `${file} (${on.length} rounds, on first ${onFirstRounds} / off first ${on.length - onFirstRounds}): ${report.join(' | ')}`;
  console.log(`[perf ${id}] ${line}`);
  test.info().annotations.push({ type: 'perf', description: `${id} ${line}` });
  for (const k of KEYS) {
    expect(extraPerOp(k), `${file} ${k} 每次多出的耗时(ms,${on.length} 轮差值中位数)`).toBeLessThan(BUDGET[k]);
  }
}
