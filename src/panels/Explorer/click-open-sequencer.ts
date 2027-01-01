// 资源管理器文件行的单击 / 双击打开排序:双击 = 两次 click(detail 1、2),第一下以预览方式打开,第二下常驻打开。打不开的文件
//(二进制 / 无权限 / 已删除)此前两下各自读盘失败、各报一次「打开失败」(toast 合并成「×2」);VSCode 双击打开失败只提示一次。
// 同一手势里(detail ≥ 2、与上一下同一文件)第二下先等第一下的结果:第一下失败 → 不再打开、不再提示;成功 → 照常常驻打开
//(预览 tab 转常驻)。真正的重复操作(下一次单击 / 双击、键盘 Enter)是新手势,照常打开并提示(通知计数照常累加)。
// BDD: src/__tests__/explorer-double-click-open/

import { getUserActivationGen } from '@/stores/editor.store';

export type ClickOpen = (path: string, preview: boolean, onSuperseded: () => void) => Promise<boolean>;

interface ClickResult {
  readonly path: string;
  /** 这一下之后文件已打开、且没有被更晚的用户选择超越。 */
  readonly result: Promise<boolean>;
  /** 这一下读盘期间被更晚的用户选择超越(结果落定后才知道)。 */
  readonly superseded: () => boolean;
  /** 这一下的打开发起后(含它自己占下的)用户激活代际;还没发起 → 发起前的。 */
  readonly startGen: () => number;
}

/**
 * 返回文件行 click 的处理:repeat = click.detail ≥ 2(同一手势里的第二下及之后)。chained = 本手势的上一下也经过了这里
 * (⇧ 双击的第一下是多选单击、不打开 → false:不能沿用更早手势留下的结果,直接常驻打开)。结果 = 这一下之后文件是否已打开,
 * 且这次打开没有在读盘期间被更晚的用户选择超越(被超越 → false:不再聚焦)。
 * 第一下被超越时第二下是否还常驻打开,按超越它的用户选择在第二下之前还是之后:之前(两下之间用户切了 tab)→ 第二下才是最新的
 * 选择,照常常驻打开;之后(双击完用户又点了别的)→ 不再打开、不抢回激活。
 */
export function createClickOpenSequencer(
  open: ClickOpen,
): (path: string, repeat: boolean, chained?: boolean) => Promise<boolean> {
  let last: ClickResult | null = null;
  const openOnce = (path: string, preview: boolean): ClickResult => {
    let superseded = false;
    const result = open(path, preview, () => {
      superseded = true;
    }).then((ok) => ok && !superseded);
    const startGen = getUserActivationGen();
    return { path, result, superseded: () => superseded, startGen: () => startGen };
  };
  return (path, repeat, chained = repeat) => {
    const prev = last;
    let next: ClickResult;
    if (repeat && chained && prev !== null && prev.path === path) {
      // 第二下这一刻:第一下发起之后已有别的用户选择 → 第二下比它新
      const newerThanSupersession = getUserActivationGen() !== prev.startGen();
      let second: ClickResult | null = null;
      const before = getUserActivationGen();
      const result = prev.result.then((ok) => {
        if (!ok && !(prev.superseded() && newerThanSupersession)) return false;
        second = openOnce(path, false);
        return second.result;
      });
      next = { path, result, superseded: () => second?.superseded() ?? false, startGen: () => second?.startGen() ?? before };
    } else {
      next = openOnce(path, !repeat);
    }
    last = next;
    return next.result;
  };
}
