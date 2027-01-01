// BDD: dock-layout-per-window-seq / 共享引用的 layout 深度检查不指数膨胀(边界审计第 157 轮)
// layout:write 的入参经 IPC structured clone 到 main,共享引用原样保留;深度校验按层展开,不该随共享引用指数膨胀
import { expect, it } from 'vitest';
import { LayoutSchema } from '../../../electron/shared/explorer-persistence-schema';

it('24 层、每层两个键指向同一个子对象的 layout(49 个对象):校验不应连续占住主进程 ≥ 1 秒', () => {
  // deeperThan 逐层把子对象全部入队、不去重也没有总量上限:每层翻倍(22 层 ≈ 0.5 秒,24 层 ≈ 2 秒,40 层耗尽内存);
  // 第 155 轮之前这一步只是浅拷贝顶层键,随后的 jsonStringLengthLowerBoundExceeds / assertJsonValue 有总量上限
  let node: unknown = { leaf: 1 };
  for (let i = 0; i < 24; i += 1) node = { a: node, b: node };
  const t0 = performance.now();
  LayoutSchema.safeParse({ version: 1, grid: node });
  expect(performance.now() - t0).toBeLessThan(1000);
}, 100_000);
