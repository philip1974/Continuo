// 点编辑器断点 gutter(行号左侧的红点列)切换该行断点(VSCode breakpointEditorContribution:左键单击 glyph margin 切换;
// 行号区仍是选中行)。已有红点 → 删除(含 adapter 校正到该行的断点),否则新增。断点记为窗口级用户断点(存到下次 launch),
// 并同步到本窗口的调试会话(见 DebugService.setUserBreakpoint)。只有能设断点的文件(JS / TS,canSetBreakpointsIn;VSCode
// debug.allowBreakpointsEverywhere 默认 false)gutter 才显示手形指针、点击才切换;其它文件(Markdown、JSON、CSS …)点空行无操作(已有的红点照样删除)。
// gutter 列本身由 debug-decorations 定义;这里在编辑器根元素上监听 mousedown(gutter 不在 contentDOM 里,
// EditorView.domEventHandlers 收不到),不改动它。BDD: src/__tests__/debug-user-controls/

import { EditorView, ViewPlugin } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import { t } from '@/i18n';
import { announce } from '@/lib/announce';
import { isMacRuntime } from '@/lib/path-cross';
import { isUserBreakpointOf, useDebugStore } from '@/stores/debug.store';
import { liveEditorViewsOf, useEditorStore } from '@/stores/editor.store';
import { canSetBreakpointsIn, DEBUG_USER_BREAKPOINTS_MAX } from '../../../../electron/shared/debug-view-channels';
import { findEditorFileTabById } from '../editor-tab-lookup';
import { isMarkdownPath } from '../editor-path-utils';
import { breakpointLinesForTab } from './debug-decoration-sync';

/** 该 view 所属 tab 的第 line 行切换断点;不是文件 tab / 不能设断点的文件上新增 → 无操作(已有红点照样删除)。 */
export function toggleBreakpointInView(view: EditorView, line: number): void {
  const editor = useEditorStore.getState();
  // 同一文件开在多个编辑器组时各组一个视图,viewRefs 只指向最近登记的那个:按各 tab 挂着的全部视图找
  let tabId: string | null = null;
  for (const id of editor.viewRefs.keys()) {
    if (editor.viewRefs.get(id) === view || liveEditorViewsOf(id).some((live) => live.view === view)) tabId = id;
  }
  const tab = tabId === null ? null : findEditorFileTabById(editor.tabs, tabId);
  // Markdown 不画红点(debug-decoration-sync 对它一律空):不能删掉看不见的断点
  if (!tab || isMarkdownPath(tab.filePath)) return;
  const debug = useDebugStore.getState();
  const present = breakpointLinesForTab(debug, tab).includes(line);
  // 只在能设断点的文件上新增;已有红点(agent 经 MCP 设在别的扩展名上的)照样能点掉
  if (!present && !canSetBreakpointsIn(tab.filePath)) return;
  // VSCode debugService addBreakpoints / removeBreakpoints:aria.status「已添加 / 已删除断点，行 N，文件 路径」(发给适配器之前播)。
  // 只播真实改变了用户断点的操作:该行已是用户断点(有会话时请求行被 adapter 校正走、红点在别的行)或已达上限(main 报错)→
  // 新增不改变用户断点,不播(仍发给 main:前者把它重新同步到会话,后者给出错误提示)。
  // 「已是用户断点」与 main 去重、无会话时的红点同一口径:只按规范化后的同一路径比较(isUserBreakpointOf,不认 realPath:
  // 符号链接 tab 与真实路径 tab 各记各的)。
  const added =
    !present &&
    !debug.userBreakpoints.some((bp) => bp.line === line && isUserBreakpointOf(tab.filePath, bp.file)) &&
    debug.userBreakpoints.length < DEBUG_USER_BREAKPOINTS_MAX;
  if (present || added) {
    announce(t(present ? 'panels.debug.breakpoint.removed' : 'panels.debug.breakpoint.added', { line, file: tab.filePath }), {
      doc: view.dom.ownerDocument,
    });
  }
  void debug.setBreakpointAt(tab.filePath, line, !present);
}

const toggleOnGutterMouseDown = ViewPlugin.fromClass(
  class {
    constructor(private readonly view: EditorView) {
      view.dom.addEventListener('mousedown', this.onMouseDown);
    }

    destroy(): void {
      this.view.dom.removeEventListener('mousedown', this.onMouseDown);
    }

    private readonly onMouseDown = (event: MouseEvent): void => {
      // macOS ⌃+单击 = 右键(弹菜单),不切换(VSCode `rightButton || (isMacintosh && leftButton && ctrlKey)`;同行号栏)
      if (event.button !== 0 || (isMacRuntime() && event.ctrlKey)) return;
      const target = event.target as Element | null;
      if (typeof target?.closest !== 'function' || target.closest('.cm-breakpoint-gutter') === null) return;
      const view = this.view;
      const y = event.clientY - view.documentTop;
      const block = view.lineBlockAtHeight(y);
      // 最后一行之下的空白(文件不满一屏 / 滚过末行):不切换(VSCode onMouseDown 遇 target.detail.isAfterLines 直接返回)。
      // lineBlockAtHeight 把超出文档高度的位置夹到最后一行,此前在末行加 / 删断点
      if (y > block.bottom) return;
      event.preventDefault();
      toggleBreakpointInView(view, view.state.doc.lineAt(block.from).number);
    };
  },
);

const BREAKPOINTS_ALLOWED_CLASS = 'cm-breakpoints-allowed';

const breakpointGutterTheme = EditorView.baseTheme({
  [`&.${BREAKPOINTS_ALLOWED_CLASS} .cm-breakpoint-gutter`]: { cursor: 'pointer' },
});

/** filePath:该编辑器当前文件的路径(随重命名变化,每次更新重算是否可设断点)。 */
export function breakpointGutterToggle(filePath: () => string): Extension {
  return [
    toggleOnGutterMouseDown,
    breakpointGutterTheme,
    EditorView.editorAttributes.of(() => (canSetBreakpointsIn(filePath()) ? { class: BREAKPOINTS_ALLOWED_CLASS } : null)),
  ];
}
