import { useEffect, useRef, type RefObject } from 'react';
import type { DockviewGroupPanelApi } from 'dockview-react';
import { coApi } from '@/lib/co-api';
import { joinWithTrailingSpace } from '@continuo-terminal/shell-quote';
import { quoteDropPaths } from '@/lib/terminal-drop-quote';
import { useT } from '@/i18n';
import { notify } from '@/notifications/notify';
import { getShellFamily } from '@/stores/terminal.store';

export interface UseTerminalDragDropInput {
  readonly sessionId: string;
  readonly focus: () => void;
  readonly api: Pick<DockviewGroupPanelApi, 'onDidLocationChange'>;
}

// 边界(E42,E41 终端 drop 兄弟):终端文件拖放此前把 dataTransfer.files 全量取 OS path 后对全部
// quotePaths()+join 一次性构造写入字符串,renderer 侧无文件数/输出长度上限。拖入海量文件/超长路径时
// 即使主 terminal.write 用 2MB schema 拒绝,renderer 已先做大量 getPathForFile IPC + 构造超大命令行
// 字符串 → UI 卡顿/内存峰值。读路径时累计:文件数超 MAX_TERMINAL_DROP_FILES 的项不再 IPC 取路径;
// 累计写入长度超 MAX_TERMINAL_DROP_CHARS 的项不再加入(按 UTF-16 码元计;每码元最坏 3 个 UTF-8 字节,
// 取主写入字节上限的 1/3,全 CJK 路径也不会被 main 按字节整次拒绝)。超限项
// 计入 skipped 提示,绝不构造/写入超大字符串。
export const MAX_TERMINAL_DROP_FILES = MAX_DROP_FILES;
export const MAX_TERMINAL_DROP_CHARS = Math.floor(TERMINAL_WRITE_MAX_BYTES / 3);

// 边界(E189/E224,E176 同族有界遍历):hasFiles 收口到共享 @/lib/window-drop(与 captureBoundedFiles /
// hasDirectoryInFirstItems 同处),Terminal 与 App.tsx 全局 drop 共用单一来源。
import { MAX_DROP_FILES, captureBoundedFiles, hasFiles } from '@/lib/window-drop';
import { hasExplorerDrag, readExplorerDragData } from '@/lib/explorer-drag';
import { TERMINAL_WRITE_MAX_BYTES } from '../../../electron/shared/terminal-session-limits';

// 边界(E189):DEV 调试日志的 types 也按上限有界读取(不全量 Array.from),防开发环境复现同类卡顿。
const DEBUG_TYPES_MAX = 32;
export function boundedTypes(dataTransfer: DataTransfer): string[] {
  const types = dataTransfer.types;
  const limit = Math.min(types.length, DEBUG_TYPES_MAX);
  const out = new Array<string>(limit);
  let count = 0;
  for (let i = 0; i < limit; i++) {
    out[count++] = types[i]!;
  }
  out.length = count;
  return out;
}

function pointInRect(
  x: number,
  y: number,
  rect: DOMRect | DOMRectReadOnly,
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    x >= rect.left &&
    x < rect.right &&
    y >= rect.top &&
    y < rect.bottom
  );
}

export function useTerminalDragDrop({
  sessionId,
  focus,
  api,
}: UseTerminalDragDropInput): {
  ref: RefObject<HTMLDivElement>;
} {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let boundDoc: Document | null = null;
    let disposed = false;
    let lastLocationType = 'grid';
    const listenerOptions = { capture: true } as const;

    const isTerminalFileDrag = (e: DragEvent): e is DragEvent & {
      dataTransfer: DataTransfer;
    } => {
      // OS 文件(Finder)或资源管理器树拖出(BDD: src/__tests__/explorer-drag-out/)
      if (!hasFiles(e.dataTransfer) && !hasExplorerDrag(e.dataTransfer)) return false;
      const dropZone = ref.current;
      if (dropZone === null) return false;
      if (!pointInRect(e.clientX, e.clientY, dropZone.getBoundingClientRect())) return false;
      // 该点最上层的元素须属于本终端:浮动编辑器组等盖在终端上时让给上层(VSCode 终端拖放控制器只挂在
      // 终端容器上,只收落在终端自身 DOM 上的事件)。xterm canvas 是终端后代照常接管(topic-24);
      // dockview 拖放指示层 pointer-events:none 不参与命中。popout 子窗按所在文档命中。右键菜单开着时外部拖入一进窗口
      // 菜单即关闭(menu-surface useDismissContextMenu),body 指针事件恢复,这里照常命中。
      const hit = dropZone.ownerDocument.elementFromPoint(e.clientX, e.clientY);
      return hit !== null && dropZone.contains(hit);
    };

    // 放置高亮:照 VSCode TerminalInstanceDragAndDropController(.terminal-drop-overlay 铺满终端,背景
    // terminal.dropBackground → editorGroup.dropBackground,即 --md-drop-background;dragleave / dragend / drop 移除)。
    // 监听挂在文档捕获阶段:每次 dragover 按落点重新判定,移到终端外 / 被别的层盖住处即移除;终端内元素之间移动
    // 的 dragleave 带 relatedTarget,不移除(防闪);离开窗口 / Esc 取消时 relatedTarget 为空 → 移除。
    // 拆分的多个终端在同一文档各挂捕获监听,接管的终端 stopImmediatePropagation 后其余终端收不到
    // dragover / drop(Finder 拖入也无 dragend),故显示前先移除同文档其它终端的覆盖层,同文档至多一个高亮,
    // 放下时接管的终端移除自己的即全清(VSCode 每个实例自己的 DragAndDropObserver 各收各的 dragleave)。
    let overlay: HTMLElement | null = null;
    const removeOtherOverlays = (doc: Document) => {
      doc.querySelectorAll('[data-terminal-drop-overlay]').forEach((el) => {
        if (el !== overlay) el.remove();
      });
    };
    const showOverlay = () => {
      const dropZone = ref.current;
      if (dropZone === null) return;
      removeOtherOverlays(dropZone.ownerDocument);
      if (overlay === null) {
        overlay = dropZone.ownerDocument.createElement('div');
        overlay.setAttribute('data-terminal-drop-overlay', '');
        overlay.setAttribute('aria-hidden', 'true');
        overlay.className = 'pointer-events-none absolute inset-0 z-terminal-overlay bg-drop';
      }
      if (overlay.parentElement !== dropZone) dropZone.appendChild(overlay);
    };
    const hideOverlay = () => {
      overlay?.remove();
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget == null) hideOverlay();
    };

    // dragenter / dragover 同一处理:接管本终端的文件拖拽(否则浏览器默认拒绝 drop)。
    const onDragEnterOrOver = (e: DragEvent) => {
      if (!isTerminalFileDrag(e)) {
        hideOverlay();
        return;
      }
      showOverlay();
      e.preventDefault();
      e.stopImmediatePropagation();
      e.dataTransfer.dropEffect = 'copy';
    };

    const onDrop = (e: DragEvent) => {
      hideOverlay();
      if (!isTerminalFileDrag(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const dataTransfer = e.dataTransfer;
      // 边界(E116,E114/E115 同族):DataTransfer.files 仅事件期有效须同步捕获,但不全量
      // Array.from 物化超大 FileList。同步截断到 MAX_TERMINAL_DROP_FILES + 1(多 1 个让下游
      // getPathForFile 循环的 cap 检测仍触发 partial_skip);未捕获的超限数记入 overLimitExtra,
      // seed 进 droppedForLimit 保证 partial_skip 计数准确。
      // 资源管理器树拖出:自定义 MIME 里就是绝对路径(含文件夹),优先于 dataTransfer.files,不必 IPC 取路径。
      const explorer = readExplorerDragData(dataTransfer, MAX_TERMINAL_DROP_FILES + 1);
      const explorerPaths = explorer?.entries.map((entry) => entry.path) ?? null;
      const fileList = dataTransfer.files;
      const totalFiles = explorer ? explorer.entries.length + explorer.overflow : fileList.length;
      const files = explorerPaths ?? captureBoundedFiles(fileList, MAX_TERMINAL_DROP_FILES + 1);
      const overLimitExtra = totalFiles - files.length;

      if (import.meta.env.DEV) {
        console.debug('[terminal-drag-drop] capture drop', {
          sessionId,
          files: totalFiles,
          types: boundedTypes(dataTransfer), // 边界(E189):有界读取,不全量物化
        });
      }

      void (async () => {
        // a11y(A140 同族):fire-and-forget async 包 try/catch —— getPathForFile() 与
        // terminal.write() 的 IPC reject(抛错而非返回 {ok:false})此前未捕获 → unhandled
        // rejection,终端拖放文件失败时无 toast/live region 反馈。catch → 复用 write_failed。
        try {
          const paths = new Array<string>(
            Math.min(files.length, MAX_TERMINAL_DROP_FILES),
          );
          let pathCount = 0;
          let webDragCount = 0;
          let droppedForLimit = overLimitExtra; // 因数量/长度上限被丢弃(E42 + E116 同步截断的超限数)
          let approxLen = 0;

          for (const file of files) {
            // 边界(E42):文件数上限 —— 超出不再 IPC 取路径(省 getPathForFile 往返)。
            if (pathCount >= MAX_TERMINAL_DROP_FILES) {
              droppedForLimit += 1;
              continue;
            }
            const path = typeof file === 'string' ? file : await coApi.window.getPathForFile(file);
            if (!path) {
              webDragCount += 1;
              continue;
            }
            // 边界(E42):累计写入长度上限 —— +3 估算 quote/空格余量,超出不再加入,防构造超大命令行。
            if (approxLen + path.length + 3 > MAX_TERMINAL_DROP_CHARS) {
              droppedForLimit += 1;
              continue;
            }
            paths[pathCount++] = path;
            approxLen += path.length + 3;
          }

          // race(R85):getPathForFile 循环可能跨多次 IPC 让权,期间用户关闭/切换 terminal panel
          // → effect cleanup(disposed=true)或以新 sessionId re-init。此处捕获的 sessionId/focus
          // 是旧实例的;不复查就 write 会向旧 session **意外注入输入**(若仍存活),或对已关闭实例
          // 弹误导性失败反馈。写前丢弃迟到任务。复用 effect 的 disposed 标志(per-effect)。
          if (disposed) return;

          paths.length = pathCount;
          const shellFamily = getShellFamily(sessionId);
          const { quoted, skipped } = quoteDropPaths(paths, shellFamily);

          // 边界(E134):写入长度上限须按 **quote 后的真实长度** 复核 —— 循环里的 path.length + 3
          // 仅估算,POSIX/PowerShell 把每个 ' 展开成多字符(如 '\''),含大量单引号的路径 quote 后可
          // 显著膨胀,构造出远超 MAX_TERMINAL_DROP_CHARS 的命令行。逐项按真实 quoted 长度累计并截断。
          const cappedQuoted = new Array<string>(quoted.length);
          let cappedQuotedCount = 0;
          let realLen = 0;
          for (const q of quoted) {
            if (realLen + q.length + 1 > MAX_TERMINAL_DROP_CHARS) {
              droppedForLimit += 1;
              continue;
            }
            cappedQuoted[cappedQuotedCount++] = q;
            realLen += q.length + 1; // +1:joinWithTrailingSpace 的分隔/尾随空格
          }
          cappedQuoted.length = cappedQuotedCount;

          if (cappedQuoted.length === 0 && skipped.length === 0) {
            // 边界(E42):无可写路径时区分「全被大小/数量上限丢弃」与「全是 web drag 无 OS path」。
            // 前者(如单个 >1MB 路径)应提示 partial_skip,而非误导性的 no_os_path。
            if (droppedForLimit > 0) {
              notify.warn(
                t('panels.terminal.drag_drop.partial_skip', {
                  count: droppedForLimit + webDragCount,
                }),
              );
            } else {
              notify.warn(t('panels.terminal.drag_drop.no_os_path'));
            }
            return;
          }

          const r = await coApi.terminal.write(
            sessionId,
            joinWithTrailingSpace(cappedQuoted),
          );
          // race(R85):write IPC 期间若已 cleanup,不 focus 旧实例、不弹(对已关闭 panel)误导性反馈。
          if (disposed) return;
          if (!r.ok) {
            notify.warn(t('panels.terminal.drag_drop.write_failed'));
          } else {
            focus();
          }

          const skippedCount = skipped.length + webDragCount + droppedForLimit;
          if (skippedCount > 0) {
            notify.warn(
              t('panels.terminal.drag_drop.partial_skip', {
                count: skippedCount,
              }),
            );
          }
        } catch {
          notify.warn(t('panels.terminal.drag_drop.write_failed'));
        }
      })();
    };

    const unbind = (doc: Document) => {
      doc.removeEventListener('dragenter', onDragEnterOrOver, listenerOptions);
      doc.removeEventListener('dragover', onDragEnterOrOver, listenerOptions);
      doc.removeEventListener('drop', onDrop, listenerOptions);
      doc.removeEventListener('dragleave', onDragLeave, listenerOptions);
      doc.removeEventListener('dragend', hideOverlay, listenerOptions);
      doc.defaultView?.removeEventListener('blur', hideOverlay);
      hideOverlay();
      boundDoc = null; // 两个调用点传的都是 boundDoc
    };

    const bind = () => {
      if (disposed || ref.current === null) return;
      const doc = ref.current.ownerDocument || document;
      if (doc === boundDoc) return;
      if (boundDoc !== null) unbind(boundDoc);
      doc.addEventListener('dragenter', onDragEnterOrOver, listenerOptions);
      doc.addEventListener('dragover', onDragEnterOrOver, listenerOptions);
      doc.addEventListener('drop', onDrop, listenerOptions);
      doc.addEventListener('dragleave', onDragLeave, listenerOptions);
      doc.addEventListener('dragend', hideOverlay, listenerOptions);
      doc.defaultView?.addEventListener('blur', hideOverlay);
      boundDoc = doc;
      if (import.meta.env.DEV) {
        console.debug('[terminal-drag-drop] rebind', {
          sessionId,
          locationType: lastLocationType,
          ownerDocUrl: doc.URL,
        });
      }
    };

    bind();
    const sub = api.onDidLocationChange((event) => {
      lastLocationType = event.location.type;
      queueMicrotask(bind);
    });

    return () => {
      disposed = true;
      sub.dispose();
      if (boundDoc !== null) unbind(boundDoc);
    };
  }, [api, focus, sessionId, t]);

  return { ref: ref as RefObject<HTMLDivElement> };
}
