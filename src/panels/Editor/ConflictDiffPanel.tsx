// 保存冲突差异 tab(VSCode「{file} (in file) ↔ {file} (in Code)」差异编辑器;懒加载 chunk,含 @codemirror/merge)。
//
// - 布局:差异区宽 > 900 左右并排(MergeView);≤ 900 单栏内联(unifiedMergeView,VSCode diffEditor.useInlineViewWhenSpaceIsLimited),
//   宽度跨过阈值时重建视图 —— 「你的版本」就是 store 里的文档,重建只换视图,内容 / 光标 / 焦点照旧。
// - 左:磁盘当前内容,只读(可聚焦、可选中复制);磁盘再次变化(dir-changed 命中该文件 / watcher 恢复)→ 重读并更新。
// - 右:你的版本 = 编辑器 store 里的同一文档:这里输入即改原 tab(原 tab 同步变脏 / 变化),原 tab 里的编辑也同步过来。
//   两向都同编辑器组之间:传原始修改、不进对方撤销栈(各自只撤自己的输入,见 CodeEditor shareDocChange)。
// - 逐行高亮 + 行内差异(@codemirror/merge highlightChanges);上一处 / 下一处差异(工具栏按钮,编辑器内 Alt+F5 / Shift+Alt+F5,
//   同 VSCode workbench.action.compareEditor.nextChange / previousChange),移动「你的版本」的光标,导航后读屏播报「第 n 处差异
//   (共 m 处),第 L 行」;工具栏的差异数 / 第几处按「你的版本」的光标算,差异块变化(含磁盘版本更新)即刷新。
// - 两侧都是文本编辑器(textCommandTarget):⌘F / ⌘/ / ⌥↑↓ / ⌘D 等经命令注册表作用于获焦的一侧,左侧只读不执行编辑类命令。
// - 接受我的版本 / 使用磁盘版本(见 conflict-compare resolveConflict)。
// - 两侧合计过大(CONFLICT_DIFF_MAX_CHARS)不计算差异,只显示提示;差异计算另有单次超时。
// - 两侧跟随 editor.wordWrap / editor.lineNumbers / editor.lineHeight / 字号与字体缩放(VSCode diffEditor.wordWrap 默认 inherit),
//   设置变化即时 reconfigure(editor-line-layout);缩进参考线 / 单词出现处高亮(editor.guides.indentation /
//   editor.occurrencesHighlight)与缩进(indentUnit / tabSize:你的版本 = 原 tab 的缩进记录,磁盘一侧按磁盘内容推断)同代码编辑器。并排两侧文本区等宽(行号 gutter 共用占位、分隔线不占文本区):merge 只在
//   差异块边界对齐,换行时同一未改动长行两侧须折成同样行数才逐行对齐。
// Markdown 按源码文本比较(markdown 高亮)。BDD: src/__tests__/editor-save-conflict-compare/

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  MergeView,
  getChunks,
  getOriginalDoc,
  originalDocChangeEffect,
  unifiedMergeView,
} from '@codemirror/merge';
import { ChangeSet, Compartment, EditorSelection, EditorState, Prec, Transaction, type Extension } from '@codemirror/state';
import { EditorView, keymap, type ViewUpdate } from '@codemirror/view';
import { Button, IconButton } from '@/design';
import { useLocale, useT } from '@/i18n/react';
import { t, translateCount } from '@/i18n';
import { coApi } from '@/lib/co-api';
import { announce } from '@/lib/announce';
import { useAnnounceText } from '@/lib/use-announce-text';
import { usePanelHostWindow, type PanelLocationApi } from '@/shell/dock/panel-host-window';
import { basename, isSameOrInsidePath } from '@/lib/path-cross';
import { onWatchRestored } from '@/lib/fs-watch-restored';
import { localizeErrorByCode } from '@/lib/localize-error';
import { FILE_NAME_TEXT_CLASS, revealInvisibleChars } from '@/lib/untrusted-text';
import { useTheme } from '@/theme';
import { useEditorStore } from '@/stores/editor.store';
import { errorCodeOf, errorMessage } from '../../../electron/shared/error-message';
import { codeEditorBasicSetup } from './codemirror-basic-setup';
import { textCommandTarget } from './codemirror-text-commands';
import { codeEditorFind } from './codemirror-find';
import { codeEditorContextMenuMarker } from './codemirror-context-menu';
import { codeEditorTheme } from './code-editor-theme';
import { editorCursor, useEditorCursorOptions } from './codemirror-cursor';
import { editorWordWrap } from './codemirror-wrapping-indent';
import {
  applyMergeScrollPastEnd,
  EDITOR_LINE_LAYOUT_THEME,
  editorLineNumbersAttrs,
  editorScrollPastEnd,
} from './editor-line-layout';
import { useSettingValue } from '@/plugins/settings/values-store';
import {
  EDITOR_DETECT_INDENTATION,
  EDITOR_FONT_FAMILY,
  EDITOR_GUIDES_INDENTATION,
  EDITOR_INSERT_SPACES,
  EDITOR_LINE_HEIGHT,
  EDITOR_LINE_NUMBERS,
  EDITOR_OCCURRENCES_HIGHLIGHT,
  EDITOR_SCROLL_BEYOND_LAST_LINE,
  EDITOR_TAB_SIZE,
  EDITOR_WORD_WRAP,
} from '@/plugins/settings/core-setting-specs';
import { editorGuides } from './codemirror-editor-guides';
import { ensureTabIndentation, resolveIndentation, useTabIndentation, type IndentSettings } from './editor-indentation';
import { useEditorFontSize, useEditorFontStyle, useEditorMouseWheelZoom } from './editor-font-zoom';
import { codeMirrorContentLabel, codeMirrorPhrases } from './codemirror-phrases';
import {
  detectLineEnding,
  indentationExtension,
  languageDescriptionFor,
  loadedLanguage,
  pickLanguage,
  registerDocChangeReceiver,
  shareDocChange,
} from './CodeEditor';
import { firstLineOf } from './vscode-language-config';
import { documentChanges, minimalChange, selectionGrowingAtEdges } from './minimal-change';
import { clearIfReloadTouched, clearUndoHistory } from './codemirror-undo-history';
import { isMarkdownPath } from './editor-path-utils';
import { findEditorFileTabById } from './editor-tab-lookup';
import { documentLineEnding, hasLineBreak, readEncodingOf, readOptionsForTab, tabEncodingOf } from './editor-encoding';
import { documentLineBreak } from './codemirror-line-ending';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';
import { rebindCodeMirrorRoots } from './codemirror-root';
import { rebindEditorRoots, registerEditorRootRebind } from './editor-root-registry';
import { codeMirrorMediaDrop } from './codemirror-media-drop';
import { indentLines, outdentLines } from './codemirror-shift-command';
import { captureStableViewport, stableViewport, stableViewportEffect } from './codemirror-stable-viewport';
import { resolveConflict, type ConflictResolution } from './conflict-compare';
import { registerConflictDiffMineView } from './conflict-diff-mine-view';
import { moveBreakpointsWithEdit } from './decorations/debug-decoration-sync';
import { conflictDiffPanelId, type ConflictDiffParams } from './conflict-diff-constants';
import { clearEditorSelectionStatus, selectionStatusOf, setEditorSelectionStatus } from './editor-selection-status';
import {
  CONFLICT_DIFF_TIMEOUT_MS,
  chunkIndexAt,
  chunkToGoTo,
  conflictDiffLayoutFor,
  dirChangeTouchesFile,
  isConflictDiffTooLarge,
  lineNumberSpacerFor,
  remeasureMergeOnLayoutChange,
  type ConflictDiffLayout,
} from './conflict-diff-model';
import { lineFirstDiff } from './conflict-line-diff';

type DiskVersion =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly text: string }
  | { readonly kind: 'error'; readonly code: string; readonly message?: string };

/**
 * 磁盘版本:挂载时读一次;之后 dir-changed 命中该文件 / watcher 恢复(断线期间可能漏了变化)→ 重读。每次只有一个读在途,
 * 在途期间的事件合并成读完后再读一次(读到最终内容,不乱序回写)。
 */
function useDiskVersion(
  filePath: string | null,
  realPath: string | undefined,
  encoding: TextEncodingId | undefined,
  /** tab 的磁盘编码:UTF-8 tab 读到「UTF-8 with BOM」时 BOM 在它看来是文首的 U+FEFF(同外部同步 / 保存前比对的同一份字节判定)。 */
  tabEncoding: TextEncodingId,
): DiskVersion {
  const [disk, setDisk] = useState<DiskVersion>({ kind: 'loading' });
  const realPathRef = useRef(realPath);
  realPathRef.current = realPath;
  useEffect(() => {
    if (filePath === null) return;
    let cancelled = false;
    let inFlight = false;
    let again = false;
    const read = (): void => {
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      // 按 tab 选定的编码读(同外部同步 / 保存前比对;缺省自动识别)
      void (encoding === undefined ? coApi.fs.readFile(filePath) : coApi.fs.readFile(filePath, { encoding }))
        .then(
          (r): DiskVersion =>
            r.ok
              ? { kind: 'ok', text: tabEncoding === 'utf8' && readEncodingOf(r) === 'utf8bom' ? `\uFEFF${r.data}` : r.data }
              : { kind: 'error', code: r.code, message: r.message },
          (err: unknown): DiskVersion => ({ kind: 'error', code: errorCodeOf(err), message: errorMessage(err) }),
        )
        .then((next) => {
          inFlight = false;
          if (cancelled) return;
          if (again) {
            again = false;
            read();
            return;
          }
          setDisk((cur) => (cur.kind === 'ok' && next.kind === 'ok' && cur.text === next.text ? cur : next));
        });
    };
    read();
    const unsubDir = coApi.fs.onDirChanged((dir, files) => {
      if (dirChangeTouchesFile(dir, files, filePath, realPathRef.current)) read();
    });
    const unsubRestored = onWatchRestored((dir) => {
      if (isSameOrInsidePath(dir, filePath)) read();
    });
    return () => {
      cancelled = true;
      unsubDir();
      unsubRestored();
    };
  }, [filePath, encoding, tabEncoding]);
  return disk;
}

/**
 * 增删指示符(VSCode diffEditor.renderIndicators 默认开:删除行 gutter 画 codicon diff-remove「−」、新增行 diff-insert「+」,
 * 并排与内联两种布局都有):画在 @codemirror/merge 的变更 gutter 里,色盲 / 强制颜色下不只靠红绿底色区分。
 * 字形用 mask(颜色 = currentColor = git 装饰色);每个符号高 1lh,纵向重复 —— 内联布局的一整块删除行只有一个 gutter 元素,
 * 照样每行一个「−」(VSCode 每行一个)。SVG 只作遮罩形状,fill / stroke 的颜色不参与显示。
 */
const indicatorMask = (path: string): string =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'><path d='${path}' stroke='black' stroke-width='1.4' stroke-linecap='round' fill='none'/></svg>`,
  )}")`;
/** 删除行「−」/ 新增行「+」的遮罩(导出供规范钉住形状不同)。 */
export const DIFF_REMOVE_INDICATOR = indicatorMask('M3.5 6h5');
export const DIFF_INSERT_INDICATOR = indicatorMask('M3.5 6h5M6 3.5v5');

const indicator = (mask: string) => ({
  content: '""',
  position: 'absolute',
  inset: '0',
  backgroundColor: 'currentColor',
  maskImage: mask,
  maskRepeat: 'repeat-y',
  maskPosition: 'center top',
  maskSize: '100% 1lh',
});

// 静态主题都是模块级常量:EditorView.theme 每次调用生成新 StyleModule 且不卸载,放进挂载路径会每打开一次累积规则
//(BDD: src/__tests__/long-session-accumulation/)。
/** 并排时两侧行号 gutter 共用的宽度占位(写在 .cm-mergeView 上的 CSS 字符串,见 lineNumberSpacerFor)。 */
const LINE_NUMBER_SPACER_VAR = '--conflict-diff-line-number-spacer';

const diffLayoutTheme = EditorView.theme({
  '&': { fontSize: 'inherit' },
  '.cm-gutters': { border: 'none' },
  // 行号 gutter 末尾一个不可见、零高的占位,文本 = 两侧共用的「位数个 9」,内边距同行号元素(CodeMirror 基础主题 0 3px 0 5px):
  // 两侧 gutter 宽度都取它(各自的占位位数 ≤ 它)→ 文本区等宽、未改动行两侧折行一致。未设变量(内联)→ 不生成。
  '.cm-lineNumbers::after': {
    content: `var(${LINE_NUMBER_SPACER_VAR}, none)`,
    display: 'block',
    height: '0',
    overflow: 'hidden',
    visibility: 'hidden',
    padding: '0 3px 0 5px',
    whiteSpace: 'nowrap',
  },
});

/**
 * 差异配色:取 git 装饰 token(已在亮 / 暗两套主题里给值),整行淡底 + 行内较深底;gutter 淡底 + 「−」/「+」指示符。
 * 差异行是整行装饰的「基底」层(background-color,优先级 0,3,0 高于编辑器主题盖默认当前行色的透明底);当前行 / 查找范围
 * 用 background-image 叠在上面,两层都可见(见 code-editor-theme)。导出供样式规范测试。
 */
export const conflictDiffTheme = EditorView.theme({
  '&.cm-merge-a .cm-changedLine': { backgroundColor: 'color-mix(in srgb, var(--md-git-deleted) 12%, transparent)' },
  '&.cm-merge-b .cm-changedLine': { backgroundColor: 'color-mix(in srgb, var(--md-git-added) 12%, transparent)' },
  '&.cm-merge-a .cm-changedText': { background: 'color-mix(in srgb, var(--md-git-deleted) 34%, transparent)' },
  '&.cm-merge-b .cm-changedText': { background: 'color-mix(in srgb, var(--md-git-added) 34%, transparent)' },
  // 变更 gutter:库默认 3px 实色条 → 12px 宽、与该行同样的淡底,里面画指示符(VSCode 的 gutter-insert / gutter-delete 底色 +
  // insert-sign / delete-sign)
  '.cm-changeGutter': { width: '12px', paddingLeft: '0' },
  '.cm-changeGutter .cm-gutterElement': { position: 'relative' },
  '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': {
    background: 'color-mix(in srgb, var(--md-git-deleted) 12%, transparent)',
    color: 'var(--md-git-deleted)',
  },
  '&.cm-merge-b .cm-changedLineGutter': {
    background: 'color-mix(in srgb, var(--md-git-added) 12%, transparent)',
    color: 'var(--md-git-added)',
  },
  '&.cm-merge-a .cm-changedLineGutter::before, .cm-deletedLineGutter::before': indicator(DIFF_REMOVE_INDICATOR),
  '&.cm-merge-b .cm-changedLineGutter::before': indicator(DIFF_INSERT_INDICATOR),
  // 单栏内联:磁盘版本被删 / 改掉的行(只读块)与其中的行内差异,配色同左侧
  '.cm-deletedChunk': { backgroundColor: 'color-mix(in srgb, var(--md-git-deleted) 12%, transparent)' },
  '.cm-deletedChunk .cm-deletedText': { background: 'color-mix(in srgb, var(--md-git-deleted) 34%, transparent)' },
  // 两侧之间的分隔线画在左侧外层(.cm-mergeViewEditor,见 MergeHost 容器类名),不画在编辑器上:flex-basis 0 的两栏按外框分配
  // 剩余空间,边框画在编辑器里会让左侧文本区窄 1px、同一长行两侧折行不同
  '.cm-content': { padding: '8px 0' },
  // 强制颜色(高对比度):底色被抹掉,行内差异改画轮廓仍可辨;gutter 保住指示符(forced-color-adjust: none + 系统色:
  // Canvas 底上 CanvasText 的「−」/「+」)
  '@media (forced-colors: active)': {
    '.cm-changedText': { outline: '1px solid CanvasText' },
    // 选择器与上面的配色规则同优先级(主题类 + 两个类),后写者胜。@media 块里不能用 &(EditorView.theme 会把 & 换成
    // 「@media …」本身,生成无效选择器),故用 .cm-changeGutter 补足优先级。
    '.cm-changeGutter .cm-changedLineGutter, .cm-changeGutter .cm-deletedLineGutter': {
      forcedColorAdjust: 'none',
      background: 'Canvas',
      color: 'CanvasText',
    },
  },
});

/** 「你的版本」不属于任何编辑器组(shareDocChange 按它排除发起组的缓存状态;不匹配任何组 → 各组缓存都套用)。 */
const NO_GROUP = '';

/** 当前视图:并排时 a = 磁盘(只读)、b = 你的版本;内联时只有 b(原文 = 磁盘版本)。 */
interface DiffViews {
  readonly a: EditorView | null;
  readonly b: EditorView;
  /** 外层 DOM(popout 重绑 root 用)。 */
  readonly dom: HTMLElement;
  /** 按当前 editor.scrollBeyondLastLine 重设底部留白(设置 / 字体 / 行高变化后)。 */
  refreshScrollPastEnd(): void;
  destroy(): void;
}

interface MergeHostProps {
  readonly layout: ConflictDiffLayout;
  readonly tabId: string;
  readonly filePath: string;
  readonly diskText: string;
  /** 导航 / 差异变化后刷新工具栏状态。 */
  readonly onChunksChanged: (count: number, current: number) => void;
  /** 父组件经此拿到导航函数(工具栏按钮用)。 */
  readonly navRef: React.MutableRefObject<((dir: 1 | -1) => void) | null>;
}

/**
 * 「你的版本」的行尾:内容有换行 → 按内容;没有 → 文档记住的行尾(tab.eol,缺省 LF;同 CodeEditor documentEolOf,VSCode 修改侧与
 * 编辑器共用文本模型的 EOL)。BDD: src/__tests__/editor-crlf-line-endings/
 */
function mineEolOf(tabId: string, text: string): '\r\n' | '\n' {
  return documentLineEnding(text, findEditorFileTabById(useEditorStore.getState().tabs, tabId)?.eol) === 'CRLF' ? '\r\n' : '\n';
}

function MergeHost({ layout, tabId, filePath, diskText, onChunksChanged, navRef }: MergeHostProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mvRef = useRef<DiffViews | null>(null);
  /** 换布局重建前「你的版本」的选区(按当前文档长度夹取后带进新视图)。 */
  const selectionRef = useRef<EditorSelection | null>(null);
  const { resolved } = useTheme();
  const locale = useLocale();
  const themeCompartment = useRef(new Compartment());
  // 光标样式 / 宽度 / 闪烁同代码编辑器(BDD: src/__tests__/editor-cursor-options/)
  const cursorCompartment = useRef(new Compartment());
  const cursorOptions = useEditorCursorOptions();
  const cursorRef = useRef(cursorOptions);
  cursorRef.current = cursorOptions;
  const phrasesCompartment = useRef(new Compartment());
  // 自动换行 / 行号同代码编辑器(VSCode diffEditor.wordWrap 默认 inherit;两侧沿用 editor.lineNumbers),变化时 reconfigure
  const wrapCompartment = useRef(new Compartment());
  const wordWrap = useSettingValue(EDITOR_WORD_WRAP.id, EDITOR_WORD_WRAP.default);
  const wordWrapRef = useRef(wordWrap);
  wordWrapRef.current = wordWrap;
  const lineNumbersCompartment = useRef(new Compartment());
  const lineNumbers = useSettingValue(EDITOR_LINE_NUMBERS.id, EDITOR_LINE_NUMBERS.default);
  const lineNumbersRef = useRef(lineNumbers);
  lineNumbersRef.current = lineNumbers;
  // editor.scrollBeyondLastLine(VSCode 差异编辑器两侧沿用 editor.*):内联布局挂 scrollPastEnd;并排布局在公共滚动容器里留白
  const pastEndCompartment = useRef(new Compartment());
  const scrollBeyondLastLine = useSettingValue(EDITOR_SCROLL_BEYOND_LAST_LINE.id, EDITOR_SCROLL_BEYOND_LAST_LINE.default);
  const scrollBeyondRef = useRef(scrollBeyondLastLine);
  scrollBeyondRef.current = scrollBeyondLastLine;
  // 缩进参考线 / 光标处单词的其它出现处高亮同代码编辑器(VSCode 差异编辑器两侧沿用 editor.guides.indentation /
  // editor.occurrencesHighlight),变化时 reconfigure
  const guidesCompartment = useRef(new Compartment());
  const guideIndentation = useSettingValue(EDITOR_GUIDES_INDENTATION.id, EDITOR_GUIDES_INDENTATION.default);
  const guideOccurrences = useSettingValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, EDITOR_OCCURRENCES_HIGHLIGHT.default) !== 'off';
  const guidesRef = useRef({ indentation: guideIndentation, occurrences: guideOccurrences });
  guidesRef.current = { indentation: guideIndentation, occurrences: guideOccurrences };
  // 缩进(indentUnit + tabSize;回车自动缩进 / Tab / ⌘] 按它,同代码编辑器。BDD: src/__tests__/editor-indentation/):
  // 「你的版本」与原 tab 是同一文档 → 同一份缩进记录(VSCode 修改侧与编辑器共用文本模型的 tabSize / insertSpaces;状态栏 /
  // 命令 / 设置改它都跟随);磁盘一侧是独立的文档(VSCode 原始侧独立模型)→ 按磁盘内容推断,三个缩进设置变化时重新推断。
  const indentCompartment = useRef(new Compartment());
  const indentSettings: IndentSettings = {
    tabSize: useSettingValue(EDITOR_TAB_SIZE.id, EDITOR_TAB_SIZE.default),
    insertSpaces: useSettingValue(EDITOR_INSERT_SPACES.id, EDITOR_INSERT_SPACES.default),
    detectIndentation: useSettingValue(EDITOR_DETECT_INDENTATION.id, EDITOR_DETECT_INDENTATION.default),
  };
  const indentSettingsRef = useRef(indentSettings);
  indentSettingsRef.current = indentSettings;
  const tabIndentation = useTabIndentation(tabId);
  const labelA = useRef(new Compartment());
  const labelB = useRef(new Compartment());
  const langA = useRef(new Compartment());
  const langB = useRef(new Compartment());
  const suppressEmit = useRef(false);
  // 右侧文档当前反映的 store 内容(本视图输入的回声不再套回视图)
  const lastSyncedRef = useRef<string | null>(null);
  const eolRef = useRef<'\r\n' | '\n'>('\n');
  // 磁盘版本(只读的左侧)是独立的文档:复制按它自己内容的行尾拼接(取值时才算,复制很少)
  const diskTextRef = useRef(diskText);
  diskTextRef.current = diskText;
  /** 换布局卸载旧视图时焦点是否在差异编辑器里(重建后据此把焦点还给「你的版本」)。 */
  const prevHadFocusRef = useRef(false);
  const onChunksRef = useRef(onChunksChanged);
  onChunksRef.current = onChunksChanged;
  const content = useEditorStore((s) => findEditorFileTabById(s.tabs, tabId)?.content ?? null);
  const reloadEpoch = useEditorStore((s) => findEditorFileTabById(s.tabs, tabId)?.reloadEpoch ?? 0);
  // 字号含字体缩放(editor.action.fontZoomIn 等;BDD: src/__tests__/font-zoom/)
  const fontSize = useEditorFontSize();
  const fontStyle = useEditorFontStyle();
  const fontFamily = useSettingValue(EDITOR_FONT_FAMILY.id, EDITOR_FONT_FAMILY.default);
  const lineHeight = useSettingValue(EDITOR_LINE_HEIGHT.id, EDITOR_LINE_HEIGHT.default);
  useEditorMouseWheelZoom(hostRef);

  /** 差异数与「第几处」:按「你的版本」(修改侧)的光标算(VSCode goToDiff 以 modified 编辑器的位置为准)。 */
  const report = useCallback((mine: EditorView) => {
    const chunks = getChunks(mine.state)?.chunks ?? [];
    onChunksRef.current(chunks.length, chunkIndexAt(chunks, mine.state.selection.main.head, 'b'));
  }, []);

  /**
   * 跳到上一处 / 下一处差异并播报位置:同 VSCode diffEditorWidget.goToDiff / _goTo,移动的是「你的版本」(修改侧)的光标;
   * 工具栏按钮 / 右侧按键 → 聚焦右侧,左侧按键 → 焦点留在左侧(两侧同一滚动容器,跳到的位置一样可见)。
   */
  const navigate = useCallback(
    (dir: 1 | -1, from?: EditorView) => {
      const mv = mvRef.current;
      if (!mv) return;
      const view = mv.b;
      const chunks = getChunks(view.state)?.chunks ?? [];
      const target = chunkToGoTo(chunks, view.state.selection.main.head, dir, (pos) => view.state.doc.lineAt(pos).number);
      if (target >= 0) {
        const c = chunks[target]!;
        view.dispatch({
          selection: { anchor: c.fromB },
          userEvent: 'select.byChunk',
          effects: EditorView.scrollIntoView(EditorSelection.range(c.toB, c.fromB)),
        });
      }
      if (from === undefined || from === view) view.focus();
      const head = view.state.selection.main.head;
      const i = chunkIndexAt(chunks, head, 'b');
      report(view);
      if (chunks.length === 0) {
        announce(t('panels.editor.conflict_diff.no_differences'), { doc: view.dom.ownerDocument });
        return;
      }
      if (i < 0) return;
      announce(
        t('panels.editor.conflict_diff.position_line', {
          n: String(i + 1),
          total: String(chunks.length),
          line: String(view.state.doc.lineAt(head).number),
        }),
        { doc: view.dom.ownerDocument },
      );
    },
    [report],
  );
  navRef.current = (dir) => navigate(dir);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const name = basename(filePath);
    const md = isMarkdownPath(filePath);
    // 「你的版本」= store 里的文档(换布局重建时也从这里取:视图里的每次输入都已同步写进 store)
    const initial = useEditorStore.getState().tabs.find((x) => x.id === tabId)?.content ?? '';
    // 文件名认不出时按首行(shebang 等)选语言,同 CodeEditor
    const firstLine = firstLineOf(initial);
    const lang = (): Extension => pickLanguage(filePath, md ? 'markdown' : undefined, firstLine);
    eolRef.current = mineEolOf(tabId, initial);
    lastSyncedRef.current = initial;
    // 换布局重建:旧视图里的焦点 / 选区带到新的「你的版本」
    const prev = selectionRef.current;
    selectionRef.current = null;
    const navKeys = Prec.high(
      keymap.of([
        { key: 'Alt-F5', run: (v) => (navigate(1, v), true) },
        { key: 'Shift-Alt-F5', run: (v) => (navigate(-1, v), true) },
      ]),
    );
    const common = (): Extension[] => [
      codeEditorBasicSetup,
      // 两侧都是完整的文本编辑器(VSCode 差异编辑器):⌘F / ⌘/ / ⌥↑↓ / ⌘D 等经命令注册表作用于获焦的一侧(只读的左侧不执行编辑类
      // 命令);查找面板同代码编辑器。BDD: src/__tests__/editor-save-conflict-compare/
      textCommandTarget(),
      codeEditorFind,
      // 右键 = VSCode 编辑器右键菜单(只读的左侧只有复制 / 命令面板;BDD: src/__tests__/edit-context-menu/)
      codeEditorContextMenuMarker,
      // 拖来的文件不改文档(CodeMirror 内建 drop 会插入路径 / 文件内容),事件冒泡给 dockview 在所在编辑器组打开;⇧ 放到右侧插入、
      // 文字拖动照常 —— 同代码编辑器(BDD: src/__tests__/explorer-drag-out/、src/__tests__/os-file-drop/)
      codeMirrorMediaDrop({ documentPath: () => filePath, markdown: md }),
      navKeys,
      themeCompartment.current.of(codeEditorTheme(resolved)),
      cursorCompartment.current.of(editorCursor(cursorRef.current)),
      phrasesCompartment.current.of(codeMirrorPhrases()),
      wrapCompartment.current.of(editorWordWrap(wordWrapRef.current)),
      lineNumbersCompartment.current.of(editorLineNumbersAttrs(lineNumbersRef.current)),
      guidesCompartment.current.of(editorGuides(guidesRef.current)),
      conflictDiffTheme,
      diffLayoutTheme,
      EDITOR_LINE_LAYOUT_THEME,
      // 切换换行前后视口顶部那一视觉行不动(同代码编辑器;并排时按外层 .cm-mergeView 滚动)
      stableViewport,
    ];
    // 状态栏光标位置项取「你的版本」(VSCode editorStatus 经 getCodeEditor 取差异编辑器的修改侧,左侧获焦也不变),按差异 tab 面板 id 登记
    const publishSelectionStatus = (state: EditorState): void =>
      setEditorSelectionStatus(tabId, conflictDiffPanelId(tabId), selectionStatusOf(state, eolRef.current.length));
    const mineExtensions: Extension[] = [
      ...common(),
      // Tab 缩进 / ⇧Tab 反缩进,同代码编辑器(只读的左侧不挂:Tab 照常移出焦点)
      keymap.of([{ key: 'Tab', run: indentLines, shift: outdentLines }]),
      labelB.current.of(codeMirrorContentLabel(t('panels.editor.conflict_diff.mine_label', { name }))),
      langB.current.of(lang()),
      // 复制 / 剪切按文档行尾拼接行(同代码编辑器,codemirror-clipboard)
      documentLineBreak.of(() => eolRef.current),
      indentCompartment.current.of(
        indentationExtension(ensureTabIndentation(tabId, filePath, initial, indentSettingsRef.current)),
      ),
      EditorView.updateListener.of((u: ViewUpdate) => {
        if (u.docChanged && !suppressEmit.current) {
          const doc = u.state.doc;
          const next = doc.sliceString(0, doc.length, eolRef.current);
          const prev = lastSyncedRef.current;
          lastSyncedRef.current = next;
          // 原始修改先套进各编辑器组的视图 / 缓存状态(不进它们的撤销栈;同编辑器组之间,见 CodeEditor shareDocChange)
          if (prev !== null) shareDocChange(tabId, NO_GROUP, u.view, prev, next, u.changes);
          useEditorStore.getState().updateContent(tabId, next);
          // 该文件的断点随这次编辑移动(同 CodeEditor:发起编辑的视图做一次;各编辑器视图随后按 value 同步不再移动)
          moveBreakpointsWithEdit(tabId, u.startState.doc, u.changes, doc);
        }
        // 差异块变了(含磁盘版本更新:并排时左侧改动经 MergeView 的 setChunks 同步过来,内联时 originalDocChangeEffect)也刷新
        if (u.docChanged || u.selectionSet || getChunks(u.startState)?.chunks !== getChunks(u.state)?.chunks) report(u.view);
        // 状态栏「行 X，列 Y」(同 CodeEditor;BDD: src/__tests__/statusbar-editor-selection/)
        if (u.docChanged || u.selectionSet || u.startState.tabSize !== u.state.tabSize) publishSelectionStatus(u.state);
      }),
    ];
    // 先按行再按字符(同 VSCode):整篇按字符比较时几十 KB 的文件改分散几行就并成一个大块
    const innerDiff = { scanLimit: 500, timeout: CONFLICT_DIFF_TIMEOUT_MS };
    const diffConfig = { ...innerDiff, override: (a: string, b: string) => lineFirstDiff(a, b, innerDiff) };
    const initialDoc = EditorState.create({ doc: initial }).doc;
    const selection = prev && prev.main.head <= initialDoc.length && prev.main.anchor <= initialDoc.length ? prev : undefined;
    let views: DiffViews;
    if (layout === 'split') {
      // 两侧行号 gutter 共用宽度占位(任一侧行数变化即更新):文本区等宽,未改动的折行长行两侧逐行对齐
      let split: MergeView | null = null;
      const syncLineNumberSpacer = (): void => {
        if (!split) return;
        const spacer = JSON.stringify(lineNumberSpacerFor(split.a.state.doc.lines, split.b.state.doc.lines));
        if (split.dom.style.getPropertyValue(LINE_NUMBER_SPACER_VAR) !== spacer) {
          split.dom.style.setProperty(LINE_NUMBER_SPACER_VAR, spacer);
        }
      };
      const spacerListener = EditorView.updateListener.of((u: ViewUpdate) => {
        if (u.docChanged) syncLineNumberSpacer();
        remeasureMergeOnLayoutChange(u, split);
      });
      const mv = new MergeView({
        a: {
          doc: diskText,
          extensions: [
            ...common(),
            EditorState.readOnly.of(true),
            documentLineBreak.of(() => detectLineEnding(diskTextRef.current)),
            labelA.current.of(codeMirrorContentLabel(t('panels.editor.conflict_diff.disk_label', { name }))),
            langA.current.of(lang()),
            indentCompartment.current.of(
              indentationExtension(resolveIndentation(filePath, diskText, indentSettingsRef.current)),
            ),
            spacerListener,
          ],
        },
        b: { doc: initialDoc, ...(selection ? { selection } : {}), extensions: [...mineExtensions, spacerListener] },
        parent: host,
        highlightChanges: true,
        gutter: true,
        diffConfig,
      });
      // 两侧在同一个滚动容器(.cm-mergeView,overflow-y: auto)里:MergeView 用占位对齐两侧行,一起滚动
      mv.dom.style.height = '100%';
      split = mv;
      syncLineNumberSpacer();
      // 底部留白随滚动容器高度变化;行高等 CodeMirror 量过后再算(写阶段)
      const syncPastEnd = () => applyMergeScrollPastEnd(mv.dom, mv.b, scrollBeyondRef.current);
      const refreshPastEnd = () => mv.b.requestMeasure({ key: syncPastEnd, read: () => null, write: syncPastEnd });
      const RO = host.ownerDocument.defaultView?.ResizeObserver;
      const pastEndObserver = RO ? new RO(refreshPastEnd) : null;
      pastEndObserver?.observe(mv.dom);
      refreshPastEnd();
      views = {
        a: mv.a,
        b: mv.b,
        dom: mv.dom,
        refreshScrollPastEnd: refreshPastEnd,
        destroy: () => {
          pastEndObserver?.disconnect();
          mv.destroy();
        },
      };
    } else {
      // 单栏内联:磁盘版本被删 / 改掉的行以只读块显示在你的版本上方;不要逐块接受 / 拒绝按钮(动作在工具栏,同并排布局)
      const view = new EditorView({
        parent: host,
        state: EditorState.create({
          doc: initialDoc,
          ...(selection ? { selection } : {}),
          extensions: [
            ...mineExtensions,
            unifiedMergeView({ original: diskText, highlightChanges: true, gutter: true, mergeControls: false, diffConfig }),
            pastEndCompartment.current.of(editorScrollPastEnd(scrollBeyondRef.current)),
          ],
        }),
      });
      view.dom.style.height = '100%';
      let appliedPastEnd = scrollBeyondRef.current;
      views = {
        a: null,
        b: view,
        dom: view.dom,
        refreshScrollPastEnd: () => {
          if (appliedPastEnd === scrollBeyondRef.current) return;
          appliedPastEnd = scrollBeyondRef.current;
          view.dispatch({ effects: pastEndCompartment.current.reconfigure(editorScrollPastEnd(appliedPastEnd)) });
        },
        destroy: () => view.destroy(),
      };
    }
    mvRef.current = views;
    // 编辑器组里同一文档的修改:同编辑器组之间(CodeEditor attachView),版本对齐 → 原样套用原始修改,不进本侧撤销栈(本侧撤销只撤
    // 本侧输入;第 262 轮 B 组:此前按单段差异进撤销栈,⌘Z 撤掉组里的输入、把组里刚撤掉的修改加回来,组里再重做就应用两次),
    // 光标 / 选区按区段映射;对不上 → 由下面的内容同步处理
    const mine = views.b;
    // 撤销 / 重做在差异 tab 活动时作用于「你的版本」(menu-commands runActiveEditorUndoRedo)
    const unregisterMine = registerConflictDiffMineView(tabId, mine);
    const unregisterReceiver = registerDocChangeReceiver(tabId, mine, (prevText, nextText, changes) => {
      if (lastSyncedRef.current !== prevText || changes.length !== mine.state.doc.length) return;
      suppressEmit.current = true;
      try {
        clearIfReloadTouched(mine, changes, () =>
          mine.dispatch({
            changes,
            selection: selectionGrowingAtEdges(mine.state.selection, changes),
            annotations: Transaction.addToHistory.of(false),
          }),
        );
      } finally {
        suppressEmit.current = false;
      }
      lastSyncedRef.current = nextText;
    });
    report(views.b);
    publishSelectionStatus(views.b.state);
    // 换布局重建:光标所在处滚回可见(新视图从顶部开始)
    if (selection) views.b.dispatch({ effects: EditorView.scrollIntoView(selection.main.head, { y: 'center' }) });
    // 焦点给右侧「你的版本」(VSCode 打开差异编辑器聚焦 modified 一侧):打开面板的通用聚焦落在内容里第一个可编辑区(左侧
    // 只读编辑器)或尚未落下(焦点在 body)时改到右侧;焦点在别处(用户已离开本面板)不抢。换布局重建时旧视图已随卸载移除,
    // 焦点落回 body,同样回到「你的版本」(此前焦点在面板外则不抢)。
    const doc = host.ownerDocument;
    const active = doc.activeElement;
    const panelRoot = host.closest('[data-conflict-diff-panel]');
    const hadFocus = prev !== null ? prevHadFocusRef.current : true;
    prevHadFocusRef.current = false;
    if (hadFocus && (active === null || active === doc.body || (panelRoot?.contains(active) ?? false))) views.b.focus();
    // 语言表里的语言包未加载 → 先纯文本,加载完一起换上
    const desc = md ? null : languageDescriptionFor(filePath, firstLine);
    if (desc && !desc.support) {
      desc.load().then(
        (support) => {
          if (mvRef.current !== views) return;
          const loaded = loadedLanguage(filePath, support, firstLine);
          views.a?.dispatch({ effects: langA.current.reconfigure(loaded) });
          views.b.dispatch({ effects: langB.current.reconfigure(loaded) });
        },
        () => {},
      );
    }
    // popout 弹出 / 收回只移动 DOM:按所在文档重绑 root(同 CodeEditor)
    const rebind = () => rebindCodeMirrorRoots(views.dom);
    rebind();
    const unregisterRoot = registerEditorRootRebind(rebind);
    return () => {
      unregisterRoot();
      unregisterMine();
      unregisterReceiver();
      clearEditorSelectionStatus(tabId, conflictDiffPanelId(tabId));
      // 换布局 / 卸载:记下「你的版本」的选区与焦点,重建时带过去
      selectionRef.current = views.b.state.selection;
      const focusedEl = host.ownerDocument.activeElement;
      prevHadFocusRef.current = focusedEl !== null && views.dom.contains(focusedEl);
      views.destroy();
      mvRef.current = null;
    };
    // 只在布局变化时重建;之后的内容 / 主题 / 语言变化走下面的 effect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  // 磁盘版本变化 → 左侧换成新内容(只派发变化段)
  useEffect(() => {
    const mv = mvRef.current;
    if (!mv) return;
    if (mv.a !== null) {
      const cur = mv.a.state.doc.toString();
      const next = mv.a.state.toText(diskText).toString();
      if (cur === next) return;
      const change = minimalChange(cur, next) ?? { from: 0, to: cur.length, insert: next };
      mv.a.dispatch({ changes: change });
      return;
    }
    // 内联:原文(磁盘版本)以 effect 更新
    const original = getOriginalDoc(mv.b.state);
    const cur = original.toString();
    const next = mv.b.state.toText(diskText).toString();
    if (cur === next) return;
    const change = minimalChange(cur, next) ?? { from: 0, to: cur.length, insert: next };
    mv.b.dispatch({ effects: originalDocChangeEffect(mv.b.state, ChangeSet.of(change, original.length)) });
  }, [diskText]);

  // 原 tab 那边程序化改内容 / 磁盘重载 / 版本对不上的修改 → 右侧按细粒度差异套用(本视图输入的回声、已按原始修改套过的跳过)。
  // 同 CodeEditor 的 value 同步:不进本侧撤销栈;重载只进某个编辑器组的撤销栈(reloadUndoGroupOf),本侧清空撤销历史。
  // BDD: src/__tests__/editor-groups/
  // 文档记住的行尾变了(对无换行的文档更改行尾序列 —— 内容没变、不走下面的内容同步)→ 之后的换行按它(同 CodeEditor)
  const docEol = useEditorStore((s) => findEditorFileTabById(s.tabs, tabId)?.eol);
  useEffect(() => {
    if (!mvRef.current || hasLineBreak(lastSyncedRef.current ?? '')) return;
    eolRef.current = docEol === 'CRLF' ? '\r\n' : '\n';
  }, [docEol]);
  const appliedEpochRef = useRef(reloadEpoch);
  useEffect(() => {
    const reload = reloadEpoch !== appliedEpochRef.current;
    appliedEpochRef.current = reloadEpoch;
    const mv = mvRef.current;
    if (!mv || content === null || content === lastSyncedRef.current) return;
    eolRef.current = mineEolOf(tabId, content);
    lastSyncedRef.current = content;
    const view = mv.b;
    const cur = view.state.doc.toString();
    const next = view.state.toText(content).toString();
    if (cur === next) {
      // 只换了行尾(原 tab 更改行尾序列):没有事务,状态栏「已选择 N」按新行尾重算(同 CodeEditor;CRLF 换行算 2)
      setEditorSelectionStatus(tabId, conflictDiffPanelId(tabId), selectionStatusOf(view.state, eolRef.current.length));
      return;
    }
    const changes = view.state.changes(documentChanges(cur, next));
    const apply = (): void =>
      view.dispatch({
        changes,
        selection: selectionGrowingAtEdges(view.state.selection, changes, reload ? view.state.doc : undefined),
        annotations: Transaction.addToHistory.of(false),
      });
    suppressEmit.current = true;
    try {
      if (reload) {
        apply();
        clearUndoHistory(view);
      } else {
        clearIfReloadTouched(view, changes, apply);
      }
    } finally {
      suppressEmit.current = false;
    }
  }, [content, reloadEpoch, tabId]);

  useEffect(() => {
    const mv = mvRef.current;
    if (!mv) return;
    mv.a?.dispatch({ effects: themeCompartment.current.reconfigure(codeEditorTheme(resolved)) });
    mv.b.dispatch({ effects: themeCompartment.current.reconfigure(codeEditorTheme(resolved)) });
  }, [resolved]);

  useEffect(() => {
    const mv = mvRef.current;
    if (!mv) return;
    const name = basename(filePath);
    mv.a?.dispatch({
      effects: [
        phrasesCompartment.current.reconfigure(codeMirrorPhrases()),
        labelA.current.reconfigure(codeMirrorContentLabel(t('panels.editor.conflict_diff.disk_label', { name }))),
      ],
    });
    mv.b.dispatch({
      effects: [
        phrasesCompartment.current.reconfigure(codeMirrorPhrases()),
        labelB.current.reconfigure(codeMirrorContentLabel(t('panels.editor.conflict_diff.mine_label', { name }))),
      ],
    });
  }, [locale, filePath]);

  // 字体族 / 行高 / 字号经 CSS 变量变化,CodeMirror 不一定察觉 → 重新量(同 CodeEditor)
  useEffect(() => {
    const mv = mvRef.current;
    mv?.a?.requestMeasure();
    mv?.b.requestMeasure();
    mv?.refreshScrollPastEnd();
  }, [fontSize, fontFamily, lineHeight]);

  useEffect(() => {
    mvRef.current?.refreshScrollPastEnd();
  }, [scrollBeyondLastLine]);

  // 换行切换:按「你的版本」记下视口顶部,两侧重配后恢复(同 CodeEditor reconfigureKeepingViewport;第 266 轮 B 组:修前并排
  // 跳到文末、内联跳到文首)。BDD: src/__tests__/editor-word-wrap-viewport/
  useEffect(() => {
    const mv = mvRef.current;
    if (!mv) return;
    const wrap = wrapCompartment.current.reconfigure(editorWordWrap(wordWrap));
    const sv = captureStableViewport(mv.b);
    mv.a?.dispatch({ effects: wrap });
    mv.b.dispatch({ effects: sv ? [wrap, stableViewportEffect(sv)] : wrap });
  }, [wordWrap]);

  useEffect(() => {
    const mv = mvRef.current;
    if (!mv) return;
    const effects = lineNumbersCompartment.current.reconfigure(editorLineNumbersAttrs(lineNumbers));
    mv.a?.dispatch({ effects });
    mv.b.dispatch({ effects });
  }, [lineNumbers]);

  useEffect(() => {
    const mv = mvRef.current;
    if (!mv) return;
    const effects = guidesCompartment.current.reconfigure(
      editorGuides({ indentation: guideIndentation, occurrences: guideOccurrences }),
    );
    // 带上原选区:单词高亮只在选区 / 文档 / 视口变化时重算(同 CodeEditor)
    for (const v of [mv.a, mv.b]) v?.dispatch({ effects, selection: v.state.selection });
  }, [guideIndentation, guideOccurrences]);

  // 「你的版本」:原 tab 的缩进变了(状态栏缩进项 / 命令 / 设置变化后重新确定)→ 跟随
  useEffect(() => {
    const mv = mvRef.current;
    if (!mv || !tabIndentation) return;
    mv.b.dispatch({ effects: indentCompartment.current.reconfigure(indentationExtension(tabIndentation)) });
  }, [tabIndentation]);

  // 磁盘一侧:缩进设置变化 → 按其内容重新推断(VSCode ModelService._updateModelOptions 同)
  const { tabSize, insertSpaces, detectIndentation } = indentSettings;
  useEffect(() => {
    const a = mvRef.current?.a;
    if (!a) return;
    const opts = resolveIndentation(filePath, a.state.doc.toString(), { tabSize, insertSpaces, detectIndentation });
    a.dispatch({ effects: indentCompartment.current.reconfigure(indentationExtension(opts)) });
  }, [filePath, tabSize, insertSpaces, detectIndentation]);

  useEffect(() => {
    const mv = mvRef.current;
    if (!mv) return;
    const effects = cursorCompartment.current.reconfigure(editorCursor(cursorOptions));
    mv.a?.dispatch({ effects });
    mv.b.dispatch({ effects });
  }, [cursorOptions]);

  return (
    <div
      ref={hostRef}
      data-conflict-diff-editors=""
      // 并排两栏间的分隔线画在左栏外层:两栏 flex-basis 0 按外框分配剩余空间,边框不占文本区(见 conflictDiffTheme 注释)
      className="h-full w-full overflow-hidden bg-canvas [&_.cm-mergeViewEditor:first-child]:border-r [&_.cm-mergeViewEditor:first-child]:border-line"
      style={fontStyle}
    />
  );
}

const CHEVRON_UP = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <path d="M4 10l4-4 4 4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const CHEVRON_DOWN = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export interface ConflictDiffPanelProps {
  /** dockview 面板 params(只由 openConflictCompare 带上;缺失 / 畸形 → 找不到文档,不渲染)。 */
  readonly params?: Partial<ConflictDiffParams>;
  /** dockview 面板 api(经 PanelHost 传入):popout 弹出 / 收回后按所在窗口重新观察差异区宽度。 */
  readonly api?: PanelLocationApi;
}

export function ConflictDiffPanel({ params, api }: ConflictDiffPanelProps) {
  const tabId = typeof params?.tabId === 'string' ? params.tabId : '';
  const groupId = typeof params?.groupId === 'string' ? params.groupId : '';
  const tr = useT();
  const filePath = useEditorStore((s) => findEditorFileTabById(s.tabs, tabId)?.filePath ?? null);
  const realPath = useEditorStore((s) => findEditorFileTabById(s.tabs, tabId)?.realPath);
  const readEncoding = useEditorStore((s) => readOptionsForTab(findEditorFileTabById(s.tabs, tabId))?.encoding);
  const tabEncoding = useEditorStore((s) => {
    const tab = findEditorFileTabById(s.tabs, tabId);
    return tab ? tabEncodingOf(tab) : 'utf8';
  });
  const disk = useDiskVersion(filePath, realPath, readEncoding, tabEncoding);
  const [busy, setBusy] = useState(false);
  const [chunks, setChunks] = useState<{ count: number; current: number }>({ count: 0, current: -1 });
  const navRef = useRef<((dir: 1 | -1) => void) | null>(null);
  const diskText = disk.kind === 'ok' ? disk.text : '';
  // 过大与否按磁盘版本到达时的两侧大小判定(编辑中不重算,免得输入跨过阈值时视图突然消失)
  const tooLarge = useMemo(() => {
    const mine = useEditorStore.getState().tabs.find((x) => x.id === tabId)?.content.length ?? 0;
    return isConflictDiffTooLarge(diskText.length, mine);
  }, [diskText, tabId]);
  const onChunksChanged = useCallback((count: number, current: number) => {
    setChunks((c) => (c.count === count && c.current === current ? c : { count, current }));
  }, []);
  // 差异区宽度 → 并排 / 内联(挂载时同步量一次,首帧即是正确布局;之后随 ResizeObserver 切换)。
  // 用所在窗口的 ResizeObserver,面板换窗口(popout)后重建:主窗的观察者观察子窗里的元素要等主窗下一次渲染才派发。
  // 移动落定后两侧视图按所在文档重绑 root(同 EditorPanel;差异 tab 活动时编辑器面板不一定收到 location 变化,否则子窗里
  // 仍按主窗文档取选区,点击处输入落到别处。BDD: src/__tests__/editor-popout-root/)
  const bodyRef = useRef<HTMLDivElement>(null);
  const hostWindow = usePanelHostWindow(api, bodyRef, rebindEditorRoots);
  const [layout, setLayout] = useState<ConflictDiffLayout | null>(null);
  const hasFile = filePath !== null;
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => setLayout((cur) => conflictDiffLayoutFor(el.getBoundingClientRect().width, cur ?? 'split'));
    measure();
    const RO = el.ownerDocument.defaultView?.ResizeObserver;
    if (!RO) return;
    const ro = new RO(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasFile, hostWindow]);

  const run = (choice: ConflictResolution): void => {
    if (busy) return;
    setBusy(true);
    void resolveConflict(tabId, groupId, choice).finally(() => setBusy(false));
  };

  // a11y:读取失败 / 过大提示与内容同次出现(自身作 live region 多数读屏不播)→ 只静态显示,出现时经常驻播报区播一次。
  // 比较由用户打开:VSCode 用户来源打开编辑器失败弹对话框(editorPanes.doShowError),读失败按错误 assertive;过大是
  // 本面板的结果说明 → polite。同一原因的重读不重播。
  const readFailedText =
    disk.kind === 'error' ? tr('panels.editor.conflict_diff.read_failed', { reason: localizeErrorByCode(disk.code, disk.message) }) : null;
  useAnnounceText(readFailedText, { politeness: 'assertive', docRef: bodyRef });
  useAnnounceText(tooLarge ? tr('panels.editor.conflict_diff.too_large') : null, { docRef: bodyRef });

  if (filePath === null) return null; // 原 tab 已关闭:面板随即关闭(conflict-compare 自动关闭)
  // 两侧标题里的文件名:不可见字符可见化 + white-space: pre(开头 / 结尾 / 连续空格照原样,BDD: file-name-invisible-chars)
  const name = revealInvisibleChars(basename(filePath));
  const sideClass = `min-w-0 flex-1 ${FILE_NAME_TEXT_CLASS} px-3 leading-6`;
  const status =
    chunks.count === 0
      ? tr('panels.editor.conflict_diff.no_differences')
      : chunks.current >= 0
        ? tr('panels.editor.conflict_diff.position', { n: String(chunks.current + 1), total: String(chunks.count) })
        : translateCount('panels.editor.conflict_diff.count', chunks.count);
  const showDiff = disk.kind !== 'loading' && !tooLarge;

  return (
    <div className="flex h-full w-full flex-col bg-canvas" data-conflict-diff-panel="">
      {/* 窄宽:按钮组整体换到下一行(靠右),仍放不下(组宽 < 单个按钮)再横向滚动;不固定高度,换行时不盖住下方代码 */}
      <div
        role="toolbar"
        aria-label={tr('panels.editor.conflict_diff.toolbar')}
        className="flex min-h-9 shrink-0 flex-wrap items-center gap-1 overflow-x-auto border-b border-line px-2 py-0.5"
      >
        <IconButton
          aria-label={tr('panels.editor.conflict_diff.previous')}
          title={tr('panels.editor.conflict_diff.previous')}
          disabled={!showDiff || chunks.count === 0}
          onClick={() => navRef.current?.(-1)}
        >
          {CHEVRON_UP}
        </IconButton>
        <IconButton
          aria-label={tr('panels.editor.conflict_diff.next')}
          title={tr('panels.editor.conflict_diff.next')}
          disabled={!showDiff || chunks.count === 0}
          onClick={() => navRef.current?.(1)}
        >
          {CHEVRON_DOWN}
        </IconButton>
        {showDiff && <span className="min-w-0 truncate px-1 text-xs text-fg-muted">{status}</span>}
        <div className="ml-auto flex shrink-0 flex-wrap justify-end gap-1">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => run('revert')}>
            {tr('panels.editor.conflict_diff.revert')}
          </Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={() => run('accept')}>
            {tr('panels.editor.conflict_diff.accept')}
          </Button>
        </div>
      </div>
      {/* 两侧标题(VSCode 差异编辑器标题「{file} (in file) ↔ {file} (in Code)」拆到两栏上方;内联时合成一行) */}
      <div className="flex h-6 shrink-0 text-xs text-fg-muted" aria-hidden="true" data-conflict-diff-sides="">
        {layout === 'unified' ? (
          <div className={sideClass}>
            {`${tr('panels.editor.conflict_diff.disk_side', { name })} ↔ ${tr('panels.editor.conflict_diff.mine_side', { name })}`}
          </div>
        ) : (
          <>
            <div className={`${sideClass} border-r border-line`}>{tr('panels.editor.conflict_diff.disk_side', { name })}</div>
            <div className={sideClass}>{tr('panels.editor.conflict_diff.mine_side', { name })}</div>
          </>
        )}
      </div>
      {readFailedText !== null && (
        <div data-conflict-diff-read-failed="" className="bg-panel-soft px-4 py-2 text-xs text-fg-muted">
          {readFailedText}
        </div>
      )}
      <div ref={bodyRef} className="min-h-0 flex-1" data-conflict-diff-body="">
        {tooLarge ? (
          <div data-conflict-diff-too-large="" className="p-4 text-sm text-fg-muted">
            {tr('panels.editor.conflict_diff.too_large')}
          </div>
        ) : (
          showDiff &&
          layout !== null && (
            <MergeHost
              layout={layout}
              tabId={tabId}
              filePath={filePath}
              diskText={diskText}
              onChunksChanged={onChunksChanged}
              navRef={navRef}
            />
          )
        )}
      </div>
    </div>
  );
}

export default ConflictDiffPanel;
