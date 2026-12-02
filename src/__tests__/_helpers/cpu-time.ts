/**
 * 耗时(毫秒),量本进程的 CPU 时间(user + system)而非墙钟。性能断言(「线性」「不卡」)用它:全量 / 多进程并发时 CPU 争用让
 * 墙钟膨胀数倍到数十倍(实测 0.6s → 24s),CPU 时间基本不受影响,平方级退化照样超出上限。
 * 只用于纯计算;要断言「不等满超时 / 子进程及时退出」这类等待时长的用例不适用。
 */
export function cpuMs(fn: () => void): number {
  const c0 = process.cpuUsage();
  fn();
  const { user, system } = process.cpuUsage(c0);
  return (user + system) / 1000;
}

/** cpuMs 的异步版:期间本进程(vitest forks 池里只跑本文件)花掉的 CPU 时间。 */
export async function cpuMsAsync(fn: () => Promise<unknown>): Promise<number> {
  const c0 = process.cpuUsage();
  await fn();
  const { user, system } = process.cpuUsage(c0);
  return (user + system) / 1000;
}
