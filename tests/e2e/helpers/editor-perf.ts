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
type Key = (typeof KEYS)[number];

/** 一轮成对测量:on / off 相邻测,onFirst = 这一轮先测 on。 */
export interface PerfRound {
  readonly on: Timing;
  readonly off: Timing;
  readonly onFirst: boolean;
}

// 统计依据(模型:第 i 轮差值 on − off = d + s_i·b + e_i,d = 真实多出的耗时,b = 先后顺序带来的系统偏差,s_i = ±1 取决于
// 这一轮先测哪侧,e_i = 正常噪声;另有偶发的单轮异常 —— 高负载下单次测量可整体偏移数百 ms,第 124 轮批内见过 min.js 输入
// on=2679ms / off=2139ms 即 5.4ms/次,同文件单独重跑为 −3.0~−0.4ms/次;第 126 轮见过 min.js 滚动顺序偏差 −8.6~−14ms/次):
// - 顺序偏差:轮次交替先测 on / off,两种顺序各取差值中位数再平均,(d + b) 与 (d − b) 中 b 抵消(estimatePerOp)。
// - 单轮异常:先测 4 轮(两种顺序各 2);只有「全部轮」与「去掉任意一轮」的判定(是否低于预算)全都一致才下结论(settled)。
//   至多一轮异常时,去掉它的那个子集是干净的,结论与干净数据一致 —— 任一方向的单轮异常翻转不了判定。去掉一轮后每组仍至少
//   1 轮,顺序偏差照样抵消。不一致(有异常,或结果本就贴近预算)就补一对(两种顺序各 1 轮)到 6 轮,按全部轮的估计判定:
//   每组 3 轮的中位数里,一轮异常无论多大,中位数都是同组另两轮(干净值)之一,影响不超过干净轮之间的正常离散
//  (单轮异常方向与真实值相反时,如真实回归 4ms/次 + 一轮 −8ms/次,中位数仍是 4);
//   不再补到更多轮(min.js 在高负载下单轮噪声可达滚动 ±25ms/次、输入 ±5ms/次,去掉一轮的估计常与预算交叉,补到 8 轮会逼近用例超时)。
// - 正常负载:差值离预算远,4 轮即全体一致(比原来的 3 轮多 1 轮;不再因结果 ≥ 预算一半就补测),最多 6 轮(原来最多 7 轮)。
// 反例(旧规则):3 轮时先测 on 组只有 2 轮、先测 off 组只有 1 轮,真实回归 4ms/次 + 那 1 轮 off 侧慢 8ms/次 → (4 + −4)/2 = 0 判过。
const MIN_ROUNDS = 4;
const MAX_ROUNDS = 6;

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** 每次操作多出的耗时:两种先测顺序各取 on − off 差值中位数再平均,除以操作次数。 */
export function estimatePerOp(rounds: readonly PerfRound[], k: Key): number {
  const diffs = (onFirst: boolean) => rounds.filter((r) => r.onFirst === onFirst).map((r) => r.on[k] - r.off[k]);
  return (median(diffs(true)) + median(diffs(false))) / 2 / OPS[k];
}

/** 判定已稳定:全部轮与去掉任意一轮的估计都落在预算同一侧。 */
function settled(rounds: readonly PerfRound[], k: Key): boolean {
  const pass = estimatePerOp(rounds, k) < BUDGET[k];
  return rounds.every((_, i) => estimatePerOp(rounds.filter((_r, j) => j !== i), k) < BUDGET[k] === pass);
}

/** 还要不要再测:不足 MIN_ROUNDS、一对只测了一半,或未到 MAX_ROUNDS 且有一项判定未稳定。 */
export function needMoreRounds(rounds: readonly PerfRound[]): boolean {
  const n = rounds.length;
  return n < MIN_ROUNDS || n % 2 === 1 || (n < MAX_ROUNDS && !KEYS.every((k) => settled(rounds, k)));
}

/**
 * 打开 file,在同一视图里交替把设置 id 设成 on / off 成对测量(先预热一轮),按每轮 on − off 的差值比较每次操作多出的耗时
 *(同一轮里 on / off 相邻,负载缓慢漂移在差值里抵消)。
 * 每轮交替先测哪一侧(偶数轮先 on、奇数轮先 off):固定先 on 后 off 时,一轮里后测的一侧系统性占便宜 / 吃亏(切换设置后的重排、
 * GC、缓存落在同一侧;第 126 轮见过 min.js 滚动差值 4 次里 3 次在 −8.6~−14ms/次),足以掩盖同幅回归。两种顺序各取差值中位数
 * 再平均,顺序偏差 b 在 (d + b) 与 (d − b) 之间抵消;轮数与单轮异常的处理见 MIN_ROUNDS 上方的统计依据。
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
  const rounds: PerfRound[] = [];
  // 偶数轮先测 on、奇数轮先测 off;先补到 MIN_ROUNDS,之后每次补一对,两种顺序轮数始终相等。
  while (needMoreRounds(rounds)) {
    const onFirst = rounds.length % 2 === 0;
    await set(onFirst ? onValue : offValue);
    const first = await measure(window, horizontal);
    await set(onFirst ? offValue : onValue);
    const second = await measure(window, horizontal);
    rounds.push(onFirst ? { on: first, off: second, onFirst } : { on: second, off: first, onFirst });
  }
  const med = (side: 'on' | 'off', k: Key) => median(rounds.map((r) => r[side][k]));
  // 每轮差值(ms/次,on 先测的轮标 ^、off 先测的轮标 v),排查判定翻转时用
  const perRound = (k: Key) => rounds.map((r) => `${r.onFirst ? '^' : 'v'}${((r.on[k] - r.off[k]) / OPS[k]).toFixed(1)}`).join(' ');
  const report = KEYS.map(
    (k) =>
      `${k} on=${med('on', k).toFixed(1)}ms off=${med('off', k).toFixed(1)}ms extra=${estimatePerOp(rounds, k).toFixed(2)}ms/op [${perRound(k)}]`,
  );
  const line = `${file} (${rounds.length} rounds): ${report.join(' | ')}`;
  console.log(`[perf ${id}] ${line}`);
  test.info().annotations.push({ type: 'perf', description: `${id} ${line}` });
  for (const k of KEYS) {
    expect(estimatePerOp(rounds, k), `${file} ${k} 每次多出的耗时(ms,${rounds.length} 轮,两种先测顺序差值中位数之均值)`).toBeLessThan(BUDGET[k]);
  }
}
