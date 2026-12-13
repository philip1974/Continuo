// 从 Finder / 桌面拖入磁盘文件 / 文件夹的放下处理(VSCode ResourcesDropHandler:文件在编辑器里打开,拖入文件夹打开为工作区)。
// 两个入口共用:窗口级 drop(App,落在编辑区以外 / 编辑器没处理的 → 活动编辑器组)与编辑器组的 dockview 放置区
// (explorer-editor-drop:落在组的中央 → 该组,边缘 → 在那一侧拆出新组;VSCode editorDropTarget 对桌面文件同样按落点拆分)。
// dockview 接收的放下会 stopPropagation,窗口级监听收不到,所以文件夹也要在这里处理。BDD: src/__tests__/os-file-drop/
import { hasOpenModalIn } from '@/design/Modal';
import { coApi } from '@/lib/co-api';
import { captureDropCandidates, hasFiles, MAX_DROP_FILES, resolveDroppedWorkspace } from '@/lib/window-drop';
import { workspaceRootSelectionGuard } from '@/lib/workspace-root-guard';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { notifyNamedFailure, notifyThrownError } from '@/notifications/notify-thrown-error';
import { switchToCheckedRoot } from '@/panels/Explorer/open-recent-root';
import { basenamePreserveTrailing } from '@/panels/Explorer/path-utils';
import { takeUnclaimedDroppedPaths } from '@/panels/Editor/editor-media-drop';
import type { SplitDirection } from '@/panels/Editor/editor-groups-actions';
import { openDroppedFiles } from './dock/explorer-editor-drop';

function eventDocument(e: Event): Document | null {
  const target = e.target as Node | null;
  if (target?.ownerDocument != null) return target.ownerDocument;
  if (target?.nodeType === 9) return target as Document;
  return typeof document === 'undefined' ? null : document;
}

/**
 * 放下的编辑器组(direction:先在它那一侧拆出新组;besidePanelId:新组建在该 dock 面板处 —— 单独成组的冲突比较 tab,见
 * explorer-editor-drop editorDropTargetOfDockGroup)。缺省 = 活动编辑器组。
 */
export interface OsDropTarget {
  readonly groupId: string;
  readonly direction?: SplitDirection;
  readonly besidePanelId?: string;
}

/**
 * 处理一次 OS 文件拖放(drop 回调里同步调用:DataTransfer 只在事件期间可读)。有文件夹 → 打开为工作区;否则打开还没被
 * 编辑器认领的普通文件(target 的组 / 拆出的新组)。不是文件拖放 → 不处理。
 */
export function openOsFilesDrop(e: DragEvent, target?: OsDropTarget): void {
  if (!hasFiles(e.dataTransfer)) return; // 边界(E224):共享 hasFiles 早停遍历
  e.preventDefault();
  // 落点所在文档(主窗或 popout 子窗)有对话框开着 → 不处理(VSCode 对话框遮挡工作台,拖入什么都不发生)。遮罩本身已拦下
  // 拖放(design Modal);这里兜住落在遮罩之上的层(如通知)冒泡到窗口级的情况。
  const doc = eventDocument(e);
  if (doc !== null && hasOpenModalIn(doc)) return;
  const dt = e.dataTransfer;
  if (dt === null) return; // 原生 DragEvent.dataTransfer 可空;hasFiles 已隐含非空,显式收窄
  const beside = target?.besidePanelId;
  const open = (paths: readonly string[]): void =>
    void (beside === undefined
      ? openDroppedFiles(paths, target?.groupId, target?.direction)
      : openDroppedFiles(paths, target?.groupId, target?.direction, { besidePanelId: beside }));

  // a11y(A149,A141 同族):同步判断 drop 是否含目录(webkitGetAsEntry 必须在事件回调同步读,
  // 进入 async 后 items 失效)。拖文件夹却打不开(listDir !ok/reject)与「只拖文件(暂不处理)
  // 静默跳过」此前无法区分 → 拖文件夹失败无 toast/live region 反馈。仅在「确实拖了目录」时报。
  // 边界(E114,E176 有界化):仅检查前 MAX_DROP_FILES 个 item,与 pickDroppedDirectory 的探测
  // 上限对齐,防超大拖放在同步 hadDirectory 探测处放大。E176:改用 hasDirectoryInFirstItems 按索引
  // 有界循环,不再 `Array.from(dt.items).slice(...)` 全量物化 DataTransferItemList(与 captureBoundedFiles 同款)。
  // 边界(E118,E114 残留 + E116 同款):同步有界捕获 dt.files(最多 MAX_DROP_FILES 个,
  // 即 pickDroppedDirectory 的探测上限),不在调用点全量 Array.from 物化超大 FileList;
  // 且同步捕获避免进入 async 后 DataTransfer.files 失效。
  // 性能:webkitGetAsEntry 已能判定时只探测目录(纯文件拖入零 listDir IPC),否则回退全量探测。
  const { files: droppedFiles, hadDirectory } = captureDropCandidates(dt, MAX_DROP_FILES);
  // 普通文件(编辑器没处理的):同步取路径(之后 DataTransfer 失效);有文件夹时不取 —— 照旧打开为工作区。
  // 文件 / 文件夹无法同步判定时(取不到 entry)先按目录探测,探测不出目录再当文件打开。
  const filePaths = hadDirectory ? [] : takeUnclaimedDroppedPaths(e);  if (droppedFiles.length === 0) {
    // 可判定为全是文件(没有要探测的目录):直接打开,不作为一次工作区选择(不让在途的「打开最近」等失效)
    if (filePaths.length > 0) open(filePaths);
    return;
  }
  // race(R18→R27):workspace 文件夹 drop 的异步解析「最新者胜」守卫 —— 连续拖入 A 后 B,若 B 先
  // resolve setRoot(B),随后 A 的旧 promise resolve 不得再 setRoot(A)(乱序覆盖,打开错误目录,
  // 后续 explorer/layout/editor 持久化基于错误 root)。全窗口共享的 workspaceRootSelectionGuard:
  // drop 与「打开最近」/ EmptyWorkspace 打开 / ExplorerHeader 切换互相失效。
  const isLatest = workspaceRootSelectionGuard.begin();
  void (async () => {
    try {
      const result = await resolveDroppedWorkspace(
        { files: droppedFiles },
        hadDirectory,
        (file) => coApi.window.getPathForFile(file),
        // perf:目录探测只看 ok → withStats:false,main 不逐项 lstat。
        (p) => coApi.fs.listDir(p, { withStats: false }),
      );
      // 期间有更新的 drop 发起 → 本次为过期请求,丢弃(不 setRoot 不反馈),由最新 drop 负责。
      if (!isLatest()) return;
      if (result.kind === 'open') {
        // 已在别的窗口打开 → 聚焦那个窗口、本窗口不变;否则切换并把焦点交给新文件树(焦点在侧栏 / 已丢失时;同最近打开)。
        await switchToCheckedRoot(result.path, isLatest, useWorkspaceStore.getState().setRoot);
      } else if (result.kind === 'error') {
        // 带文件夹名(同资源管理器读目录失败的句式),只给原因看不出是哪个文件夹打不开
        notifyNamedFailure('panels.explorer.load_failed_named', { name: basenamePreserveTrailing(result.path) }, result);
      } else if (filePaths.length > 0) {
        open(filePaths);
      }
    } catch (err) {
      if (!isLatest()) return;
      notifyThrownError(err);
    }
  })();
}
