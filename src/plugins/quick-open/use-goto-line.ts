// Quick Open「转到行 / 列」模式(查询以 `:` 开头;⌃G 打开时预填)。对齐 VSCode GotoLineQuickAccessProvider:
// - 目标 = 打开 Quick Open 前获焦的文本编辑器视图(含编辑器组之外的冲突比较两侧、搜索编辑器结果;VSCode 差异编辑器同样作用于
//   获焦一侧),否则触发窗口的编辑器组的活动文本编辑器 —— 与文本命令同一规则(commandTextTarget),另外组只被终端 / 输出挡住时
//   照常(与 ⇧⌘O 同,确认时先露出组;gotoLineTextTarget);没有(无 tab / 图片 / Markdown 编辑·预览 / 被设置页等挡住)→ 提示
//   「请先打开文本编辑器」;
// - 输入时实时预览(VSCode updatePickerAndEditor:目标居中 + 该行整行 rangeHighlight,**不移光标** —— 光标不进折叠区,
//   折叠不被展开;焦点留在输入框);Enter 确认:光标到目标(在折叠里则展开该折叠,同 VSCode setSelection)并把焦点交给编辑器;
// - Esc 取消 / 删掉 `:` 离开该模式 → 清掉高亮、滚动位置回到打开前(VSCode 同:未确认就恢复视图状态);
// - 行号越界夹到文档范围内(VSCode 对越界不跳;此处按产品要求夹取)。
// - 后退 / 前进的导航记录:预览与取消恢复不动光标、不记;Enter 记「原位置 → 目标」(BDD: src/__tests__/editor-navigation-history/)。
// scrollToLine 依赖 @codemirror/view,动态 import(loadScrollToLine;Quick Open 在启动路径上,不把编辑器引擎拖进启动包)。
// BDD: src/__tests__/editor-goto-line/

import { useEffect, useMemo, useRef } from 'react';
import type { EditorSelection, StateEffect } from '@codemirror/state';
import { useT } from '@/i18n';
import { gotoLineTextTarget, type CommandTextTarget } from '@/panels/Editor/editor-text-commands';
import { revealEditorGroupPanel } from '@/panels/Editor/editor-groups-actions';
import { navigationSelectionOf, notifyEditorSelection } from '@/panels/Editor/navigation-history';
import {
  clearEditorPreview,
  loadScrollToLine,
  previewEditorLine,
  type ScrollSnapshotOf,
} from '@/panels/Editor/markdown-symbol-navigation';
import { indexAtVisibleColumn, visibleColumnAt } from '@/panels/Editor/visible-columns';
import { clampGotoLine, isGotoLineQuery, parseGotoLineQuery, type GotoLineRequest } from './goto-line';

interface GotoTarget extends CommandTextTarget {
  /** 进入该模式时的选区(提示文案、确认时的导航记录)与滚动位置(取消时恢复)。 */
  readonly selection: EditorSelection;
  readonly scroll: StateEffect<unknown>;
}

/** 目标视图(没有 → null;被终端等视图挡住、DOM 已摘下的编辑器组视图照常,见 gotoLineTextTarget)。 */
function resolveGotoTarget(textTarget: CommandTextTarget | undefined, scrollOf: ScrollSnapshotOf): GotoTarget | null {
  if (!textTarget) return null;
  const { view } = textTarget;
  return { ...textTarget, selection: view.state.selection, scroll: scrollOf(view) };
}

const takeScrollSnapshot: ScrollSnapshotOf = (view) => view.scrollSnapshot();

/** 清掉预览高亮并回到打开前的滚动位置(预览不移光标,选区本就未动)。 */
function restoreTarget(target: GotoTarget): void {
  const { view } = target;
  clearEditorPreview(view);
  if (!view.dom.isConnected) return;
  try {
    view.dispatch({ effects: target.scroll });
  } catch {
    // 期间文档被替换得比原位置短(外部同步)→ 不恢复
  }
}

export interface GotoLineState {
  /** 查询处于转到行模式(以 `:` 开头)。 */
  readonly active: boolean;
  /** 唯一一行的文案(VSCode 同:提示 / 「转到第 N 行」)。 */
  readonly message: string;
  /** 有可跳转的目标(Enter 生效)。 */
  readonly canAccept: boolean;
  /** 确认跳转:关闭 Quick Open,光标移到目标并聚焦编辑器。 */
  readonly accept: () => void;
}

/**
 * 转到行的目标夹到文档里,列按可视列(VSCode 1.108+ gotoLineQuickAccess parsePosition「Treat column number as visible column」):
 * 列夹到 [1, 本行可视宽度 + 1],负数从行尾数(可视宽度 + 1 + 列),再按 columnFromVisibleColumn 换成字符列(tab 按 tabSize 展开)。
 */
function clampGotoLineVisible(
  request: GotoLineRequest,
  state: { readonly doc: { readonly lines: number; line(n: number): { readonly length: number; readonly text: string } }; readonly tabSize: number },
): GotoLineRequest {
  const { line } = clampGotoLine({ line: request.line }, state.doc);
  if (request.column === undefined) return { line };
  const text = state.doc.line(line).text;
  const max = visibleColumnAt(text, text.length, state.tabSize) + 1;
  const visible = Math.min(Math.max(request.column < 0 ? max + request.column : request.column, 1), max);
  return { line, column: indexAtVisibleColumn(text, visible - 1, state.tabSize) + 1 };
}

/**
 * scrollOf:取打开前的滚动位置。Quick Open 传会话级的那一份(`@` / `:` 共用):从 `@` 预览改成 `:` 时,`@` 的恢复滚动
 * 要等 CodeMirror 下一次测量才落地,此时重新取快照会取到 `@` 预览滚到的位置。
 * textTargetOf:目标视图。Quick Open 传打开时取的那一份(打开后焦点已在输入框,获焦的文本视图只能在打开前取)。
 */
export function useGotoLine(
  query: string,
  close: () => void,
  scrollOf: ScrollSnapshotOf = takeScrollSnapshot,
  textTargetOf: () => CommandTextTarget | undefined = gotoLineTextTarget,
): GotoLineState {
  const t = useT();
  const active = isGotoLineQuery(query);
  // 进入该模式时取一次目标与原位置(模式内不再变化)。
  // eslint-disable-next-line react-hooks/exhaustive-deps -- scrollOf / textTargetOf 在一次 Quick Open 内不变
  const target = useMemo(() => (active ? resolveGotoTarget(textTargetOf(), scrollOf) : null), [active]);
  const acceptedRef = useRef(false);
  const request = active ? parseGotoLineQuery(query) : null;
  const resolved = target && request ? clampGotoLineVisible(request, target.view.state) : null;
  const line = resolved?.line;
  const column = resolved?.column;

  // 离开该模式 / Quick Open 关闭而未确认 → 回到原位置。
  useEffect(() => {
    if (!target) return;
    acceptedRef.current = false;
    loadScrollToLine().catch(() => {});
    return () => {
      if (acceptedRef.current) clearEditorPreview(target.view);
      else restoreTarget(target);
    };
  }, [target]);

  // 实时预览:有目标 → 滚过去并高亮该行(光标不动、不抢焦点);输入变回无效 → 回到原位置。
  useEffect(() => {
    if (!target) return;
    if (line === undefined) restoreTarget(target);
    else void previewEditorLine(target.view, line, column);
  }, [target, line, column]);

  const accept = (): void => {
    if (!target || !request || line === undefined) return;
    acceptedRef.current = true;
    const { view } = target;
    close();
    // 编辑器组 / 冲突比较差异 tab 被终端 / 输出挡住 → 先露出(同 ⇧⌘O;预览期间视图不可见,预览不生效)
    const panelId = target.tab?.groupId ?? target.searchEditorGroupId ?? target.diffPanelId;
    if (panelId !== undefined) revealEditorGroupPanel(panelId);
    void loadScrollToLine().then(
      (scrollToLine) => {
        if (!view.dom.isConnected) return;
        // 导航记录:先记打开前的位置,再由跳转记目标。预览不移光标,此刻视图的选区就是原位置 —— 不用进入时存的偏移
        //(选择器开着时文档变了,旧偏移套在新文档上是别的行)
        if (target.tab)
          notifyEditorSelection(target.tab.groupId, target.tab.tabId, navigationSelectionOf(view.state.doc, view.state.selection));
        // 按此刻的文档重新夹取:选择器开着时文档可能被外部重载变短(文档变化不触发重渲,渲染时算的行号已越界 → 原地不动)
        const now = clampGotoLineVisible(request, view.state);
        scrollToLine(view, now.line, now.column, undefined, { focus: false, source: 'jump' });
        // Modal 关闭时把焦点还给打开前的元素(可能不是编辑器,如从命令面板执行)→ 下一帧再交给编辑器。
        requestAnimationFrame(() => {
          if (view.dom.isConnected) view.focus();
        });
      },
      () => {},
    );
  };

  let message = '';
  if (active) {
    if (!target) message = t('quick_open.goto.no_editor');
    else if (line !== undefined)
      message =
        column !== undefined ? t('quick_open.goto.line_column', { line, column }) : t('quick_open.goto.line', { line });
    else {
      const doc = target.view.state.doc;
      const head = target.selection.main.head;
      const at = doc.lineAt(Math.min(head, doc.length));
      const params = { line: at.number, column: head - at.from + 1, max: doc.lines };
      message = doc.lines > 1 ? t('quick_open.goto.current', params) : t('quick_open.goto.current_single', params);
    }
  }
  return { active, message, canAccept: line !== undefined, accept };
}
