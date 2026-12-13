import { coApi } from '@/lib/co-api';
import { workspaceRootSelectionGuard } from '@/lib/workspace-root-guard';
import { focusWindowIfWorkspaceOpen } from '@/lib/focus-workspace-window';
import { notifyFailure, notifyNamedFailure, notifyThrownError } from '@/notifications/notify-thrown-error';
import { basenamePreserveTrailing } from './path-utils';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { focusWorkbenchPart, WORKBENCH_PART_ATTR } from '@/shell/focus-parts';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { requestExplorer } from './explorer-requests';

// race(R27,R18/R19 同族收口):改用全窗口共享的 workspaceRootSelectionGuard,使「打开最近」与
// drop / EmptyWorkspace 打开 / ExplorerHeader 切换 互相失效(全局 last-wins,见 guard 注释)。
// 连点最近目录 A→B 时,迟到的 A listDir 成功不得 setRoot(A) 覆盖后选的 B;且别的入口发起新选择
// 时本入口在途的探测同样作废。

/**
 * a11y(A147,A146/A141 同族):点击「最近打开」目录前先 listDir 探测可访问性。最近目录可能已被
 * 删除 / 移动 / 失去权限 —— 直接 setRoot 会切进一个空白 Explorer(FolderTree 的 dataLoader
 * listDir 失败默认仅 console.warn,无 onIpcWarn notify),用户(尤其键盘/屏幕阅读器)只看到
 * 切换「没反应」却不知 root 已失效。探测失败 → notify.error 且不切换;成功才 setRoot。
 *
 * race(R19):listDir 探测是异步,连点 A→B 时旧探测结果不得乱序覆盖新选择 → latest 守卫。
 */
// 目录已不存在(删除 / 移走)的错误码:VSCode 此时询问是否从「最近打开」列表删除,而不是只报错。
const MISSING_CODES: ReadonlySet<string> = new Set(['FS_NOT_FOUND', 'WORKSPACE_NOT_FOUND']);

/** 要打开的文件夹读不到(权限等):提示带文件夹名(同资源管理器读目录失败的句式),只给原因看不出是哪个文件夹。 */
function notifyUnreadableFolder(path: string, failure: { readonly code: string; readonly message?: string }): void {
  notifyNamedFailure('panels.explorer.load_failed_named', { name: basenamePreserveTrailing(path) }, failure);
}

export async function openRecentRootOrNotify(
  path: string,
  setRoot: (p: string) => void,
  /** 目录已不存在时调用(代替 toast;调用方询问是否从列表删除)。缺省则照常 toast。 */
  onMissing?: (p: string) => void,
  /** 侧栏外的入口(欢迎页)所在容器:切换后焦点仍在它里面,同样交给新文件树(见 handOffFocusAfterRootChange)。 */
  focusOrigin?: Element | null,
): Promise<void> {
  const isLatest = workspaceRootSelectionGuard.begin();
  try {
    // perf:只看 ok(可访问性探测)→ withStats:false,main 不逐项 lstat。
    const r = await coApi.fs.listDir(path, { withStats: false });
    // 期间有更新的「打开最近」发起 → 本次过期,丢弃(不 setRoot 不报),由最新一次负责。
    if (!isLatest()) return;
    if (!r.ok) {
      if (onMissing !== undefined && MISSING_CODES.has(r.code)) onMissing(path);
      else notifyUnreadableFolder(path, r);
      return;
    }
    await switchToCheckedRoot(path, isLatest, setRoot, focusOrigin);
  } catch (err) {
    if (!isLatest()) return;
    notifyThrownError(err);
  }
}

/**
 * 在新窗口打开最近的文件夹(「打开最近」⌘Enter / ⌘ 单击,Windows / Linux Ctrl;VSCode openRecent 的 forceNewWindow):同「在新窗口
 * 打开文件夹…」走 window.create({ workspace })—— main 发现它已在某个窗口打开就聚焦那个窗口,不再开第二个。先探测可访问性(同
 * openRecentRootOrNotify):目录已不存在 → onMissing(询问是否从列表删除),其它失败 → toast。不改本窗口(root / 焦点)。
 */
export async function openRecentRootInNewWindow(path: string, onMissing?: (p: string) => void): Promise<void> {
  try {
    const r = await coApi.fs.listDir(path, { withStats: false });
    if (!r.ok) {
      if (onMissing !== undefined && MISSING_CODES.has(r.code)) onMissing(path);
      else notifyUnreadableFolder(path, r);
      return;
    }
    const cr = await coApi.window.create({ workspace: path });
    if (!cr.ok) notifyFailure(cr, { mirror: false });
  } catch (err) {
    notifyThrownError(err);
  }
}

/**
 * 已确认可打开的目录 → 切到它(最近打开 / 拖入文件夹共用):已在别的窗口打开 → 那个窗口已被聚焦,本窗口(含焦点)不变
 *(VSCode 同);期间有更新的选择 → 作废;否则 setRoot 并把焦点交给新 root 的文件树(handOffFocusAfterRootChange)。
 */
export async function switchToCheckedRoot(
  path: string,
  isLatest: () => boolean,
  setRoot: (p: string) => void,
  focusOrigin?: Element | null,
): Promise<void> {
  if (await focusWindowIfWorkspaceOpen(path)) return;
  if (!isLatest()) return;
  setRoot(path);
  handOffFocusAfterRootChange(focusOrigin);
}

/**
 * 本窗口切换 / 关闭 root 之后的焦点接手(最近打开 / 拖入文件夹 / 关闭文件夹共用)。等到下一帧再判断:此时 React 已提交、随 root
 * 变化的入口(「更多操作」/ 空态或欢迎页的最近项 / 文件树行)已卸载、关闭弹窗(命令面板 / 打开最近)的焦点还原也已完成。焦点已丢失
 *(body)、在侧栏里(含弹窗还原到已卸载树行的祖先、落到侧栏调宽拖拽条)或仍在触发入口所在容器 focusOrigin(欢迎页)里 → 交出:
 * 有 root → 新 root 的文件树(VSCode:切换文件夹后焦点在资源管理器;focusTree 请求,树加载完再给);无 root(关闭文件夹)→ 侧栏
 * 空态「打开文件夹」(同显示资源管理器无工作区的落点)。焦点已在别处(编辑器 / 终端,或弹窗还原到的侧栏外元素)→ 不抢。
 * 入口在 popout 子窗(欢迎页弹出):判断子窗自己的焦点,焦点不跨窗(文件树在主窗)—— 子窗焦点丢失时落到入口所在容器(欢迎页根)。
 * BDD: src/__tests__/explorer-commands/(§4)、src/__tests__/welcome-page/、src/__tests__/open-recent/
 */
export function handOffFocusAfterRootChange(focusOrigin?: Element | null): void {
  const doc = focusOrigin?.ownerDocument ?? document;
  (doc.defaultView ?? window).requestAnimationFrame(() => {
    if (doc !== document) {
      if (focusWithinOrLost(doc, null) && focusOrigin?.isConnected === true) (focusOrigin as HTMLElement).focus();
      return;
    }
    const sidebar = doc.querySelector(`[${WORKBENCH_PART_ATTR}="sidebar"]`);
    if (!focusWithinOrLost(doc, sidebar) && focusOrigin?.contains(doc.activeElement) !== true) return;
    const root = useWorkspaceStore.getState().root;
    if (root === null) focusWorkbenchPart('sidebar', doc);
    else requestExplorer({ kind: 'focusTree', root });
  });
}
