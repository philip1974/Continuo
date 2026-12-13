/**
 * 耗时(毫秒),量本进程的 CPU 时间(user + system)而非墙钟。性能断言(「线性」「不卡」)用它:全量 / 多进程并发时 CPU 争用让
 * 墙钟膨胀数倍到数十倍(实测 0.6s → 24s),CPU 时间基本不受影响,平方级退化照样超出上限。
 * 只用于纯计算;要断言「不等满超时 / 子进程及时退出」这类等待时长的用例不适用。
 * 同步版量当前线程(process.threadCpuUsage):进程级 CPU 时间还含 V8 并发 GC / 编译线程,以及 threads 池里同进程的
 * vitest 主线程(CI Windows 用 --pool=threads),同一次调用实测在 17–65ms 间跳动。
 */
export function cpuMs(fn: () => void): number {
  const c0 = process.threadCpuUsage();
  fn();
  const { user, system } = process.threadCpuUsage(c0);
  return (user + system) / 1000;
}

/** cpuMs 的异步版:期间本进程(vitest forks 池里只跑本文件)花掉的 CPU 时间。 */
export async function cpuMsAsync(fn: () => Promise<unknown>): Promise<number> {
  const c0 = process.cpuUsage();
  await fn();
  const { user, system } = process.cpuUsage(c0);
  return (user + system) / 1000;
}
