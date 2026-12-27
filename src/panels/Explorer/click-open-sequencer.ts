// 资源管理器文件行的单击 / 双击打开排序:双击 = 两次 click(detail 1、2),第一下以预览方式打开,第二下常驻打开。打不开的文件
//(二进制 / 无权限 / 已删除)此前两下各自读盘失败、各报一次「打开失败」(toast 合并成「×2」);VSCode 双击打开失败只提示一次。
// 同一手势里(detail ≥ 2、与上一下同一文件)第二下先等第一下的结果:第一下失败 → 不再打开、不再提示;成功 → 照常常驻打开
//(预览 tab 转常驻)。真正的重复操作(下一次单击 / 双击、键盘 Enter)是新手势,照常打开并提示(通知计数照常累加)。
// BDD: src/__tests__/explorer-double-click-open/

export type ClickOpen = (path: string, preview: boolean, onSuperseded: () => void) => Promise<boolean>;

/**
 * 返回文件行 click 的处理:repeat = click.detail ≥ 2(同一手势里的第二下及之后)。chained = 本手势的上一下也经过了这里
 * (⇧ 双击的第一下是多选单击、不打开 → false:不能沿用更早手势留下的结果,直接常驻打开)。结果 = 这一下之后文件是否已打开,
 * 且这次打开没有在读盘期间被更晚的用户选择超越(被超越 → false:不再聚焦;双击的第二下不再常驻打开、抢回激活)。
 */
export function createClickOpenSequencer(
  open: ClickOpen,
): (path: string, repeat: boolean, chained?: boolean) => Promise<boolean> {
  let last: { readonly path: string; readonly result: Promise<boolean> } | null = null;
  const openOnce = (path: string, preview: boolean): Promise<boolean> => {
    let superseded = false;
    return open(path, preview, () => {
      superseded = true;
    }).then((ok) => ok && !superseded);
  };
  return (path, repeat, chained = repeat) => {
    const prev = last;
    const result =
      repeat && chained && prev !== null && prev.path === path
        ? prev.result.then((ok) => (ok ? openOnce(path, false) : false))
        : openOnce(path, !repeat);
    last = { path, result };
    return result;
  };
}
