// 代码编辑器(CodeEditor / 冲突比较;Markdown 源码模式同)的复制 / 剪切 / 粘贴,对齐 VSCode 编辑器剪贴板:
// - 无选区复制 / 剪切 = 整行(VSCode editor.emptySelectionClipboard 默认开):剪贴板文本带行尾换行(外部粘贴得到完整一行,
//   不再插在行中间);另写一份编辑器元数据(EDITOR_CLIPBOARD_MIME,对应 VSCode 的 `vscode-editor-data`:isFromEmptySelection /
//   multicursorText / mode)。粘贴时看到「整行」标记且光标都无选区 → 整行插到光标所在行上方,光标随原位置下移
//   (VSCode PasteOperation pasteOnNewLine + ReplaceCommandThatPreservesSelection)。元数据走 DataTransfer 自定义类型,
//   Chromium 把它放进系统剪贴板的 Web 自定义数据格式 —— 跨窗口(另一个渲染进程)同样读得到,VSCode 也靠它跨窗口;
//   此前 CodeMirror 只靠模块级 lastLinewiseCopy,只在同一渲染进程有效。
// - 空光标与非空选区混合(VSCode getPlainTextToCopy / DeleteOperations.cut):空光标取整行(带换行)、非空取选区;剪切空光标删
//   整行、非空删选区;删除范围重叠时丢掉序号较大的那个(VSCode _getLoserCursorMap),剪贴板仍含全部段。
// - 多光标:各段文本(multicursorText)随元数据带上;粘贴时光标数与段数相同 → 逐个分配;否则(非整行)按行数等于光标数
//   拆开分配(VSCode multiCursorPaste 默认 spread:先去掉末尾一个换行)。
// - 剪切整行的删除范围照 VSCode DeleteOperations.cut:非末行删到下一行行首;末行(且不止一行、上一刀没删到本行)连同前一个
//   换行一起删;只有一行 → 删掉该行内容。
// - 复制 / 剪切的文本按文档行尾拼接行(documentLineBreak;CRLF 文件得 \r\n,VSCode getPlainTextToCopy 用模型 EOL)。
// - 复制带语法高亮的 HTML(VSCode editor.copyWithSyntaxHighlighting 默认开;见 copy-html.ts)。
// - 粘贴 / 剪切前后各断开撤销(VSCode 粘贴 / 剪切 shouldPushStackElementBefore / After):紧接着的输入不与它合成一次撤销。
// 外部粘贴(无元数据)只多了撤销断点,插入位置不变。只认 clipboardData 可用的事件(Chromium 总可用),否则交还 CodeMirror 原处理。
// - 编辑区没有焦点(焦点在 tab / 树 / Modal,DOM 选区仍留在编辑器里)→ 复制 / 剪切 / 粘贴都不作用于编辑器(VSCode 只在
//   hasTextFocus 时执行编辑器剪贴板;见 lacksClipboardFocus)。Markdown 编辑模式(含代码块)同,见 milkdown-writing-keys。
// BDD: src/__tests__/editor-clipboard/

import {
  EditorSelection,
  type EditorState,
  type Extension,
  Prec,
  type SelectionRange,
  type TransactionSpec,
} from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { languageIdentity } from './codemirror-long-line';
import { copyHtmlFromView } from './copy-html';
import { documentLineBreak } from './codemirror-line-ending';

/** 编辑器剪贴板元数据的 MIME 类型(DataTransfer 自定义类型;对应 VSCode 的 `vscode-editor-data`)。 */
export const EDITOR_CLIPBOARD_MIME = 'application/x-continuo-editor';

/** 复制的文本超过此长度不生成 HTML(VSCode generateDataToCopy:sourceText.length < 65536)。 */
export const COPY_HTML_MAX_TEXT = 65536;

/** 编辑器剪贴板元数据(JSON 写在 EDITOR_CLIPBOARD_MIME 下)。 */
export interface EditorClipboardMeta {
  readonly version: 1;
  /** 全部选区为空时的整行复制(VSCode isFromEmptySelection;这里多光标整行复制也算)。 */
  readonly linewise: boolean;
  /** 多段复制时的各段文本(VSCode multicursorText);单段 → null。 */
  readonly multicursorText: readonly string[] | null;
  /** 语言名(VSCode mode);纯文本 → null。 */
  readonly mode: string | null;
}

export interface EditorCopyData {
  readonly text: string;
  readonly meta: EditorClipboardMeta;
  /** 剪切时删除的范围(升序、不重叠)。 */
  readonly cutRanges: readonly { readonly from: number; readonly to: number }[];
  /** 生成 HTML 的范围(只有一个选区才给,VSCode getRichTextToCopy 同:多选区不给 HTML);空选区 = 整行内容(不含换行)。 */
  readonly htmlRange: { readonly from: number; readonly to: number } | null;
}

function outputFilter(state: EditorState, text: string): string {
  for (const filter of state.facet(EditorView.clipboardOutputFilter)) text = filter(text, state);
  return text;
}

/**
 * 去掉重叠的删除:按结束位置从后往前排,相邻两个重叠(后者起点 < 前者终点)→ 丢掉序号(选区顺序)较大的那个,回退一步再比。
 * 每个选区至多一个改动,序号即数组下标;返回留下的改动(原对象)。剪贴板文本不受影响(VSCode 先按全部选区复制,再执行剪切)。
 * mac ⌃T(codemirror-transpose)同用。
 * Ported from microsoft/vscode src/vs/editor/common/cursor/cursor.ts(CommandExecutor._getLoserCursorMap),MIT License,
 * © Microsoft Corporation(见 LICENSE-3RD-PARTY.md)。
 */
export function dropOverlappingLosers<T extends { readonly from: number; readonly to: number }>(edits: readonly T[]): T[] {
  const ops = edits.map((edit, major) => ({ edit, major }));
  ops.sort((a, b) => b.edit.to - a.edit.to || b.edit.from - a.edit.from);
  for (let i = 1; i < ops.length; i++) {
    const prev = ops[i - 1]!;
    const cur = ops[i]!;
    if (prev.edit.from < cur.edit.to) {
      const loser = prev.major > cur.major ? i - 1 : i;
      ops.splice(loser, 1);
      i = loser === i ? i - 1 : Math.max(i - 2, 0);
    }
  }
  return ops.map((o) => o.edit);
}

/**
 * 当前选区要复制的内容(纯函数;照 VSCode getPlainTextToCopy / DeleteOperations.cut)。有空光标 → 按选区顺序:空光标取所在
 * 整行(带换行,与上一个选区同行则跳过)、非空选区取选区文本;全部非空 → 各选区文本。剪切:空光标删整行、非空删选区。
 */
export function editorCopyData(state: EditorState): EditorCopyData {
  const ranges = state.selection.ranges;
  const mode = languageIdentity(state)?.name ?? null;
  const pieces: string[] = [];
  const wholeLine: boolean[] = []; // 该段是否为空光标的整行(已带换行)
  const cutRanges: { from: number; to: number }[] = [];
  const linewise = ranges.every((r) => r.empty);
  const doc = state.doc;
  // 行间按文档行尾拼接(CRLF 文件复制得 \r\n;VSCode getPlainTextToCopy 用模型 EOL)
  const eol = state.facet(documentLineBreak)();
  let prevLine = 0;
  // 上一个空光标整行删除范围终点所在的行(VSCode DeleteOperations.cut 的 lastCutRange.endLineNumber)
  let lastCutEndLine = -1;
  for (const r of ranges) {
    const line = doc.lineAt(r.from);
    if (!r.empty) {
      pieces.push(outputFilter(state, doc.sliceString(r.from, r.to, eol)));
      wholeLine.push(false);
      cutRanges.push({ from: r.from, to: r.to });
    } else {
      // 剪贴板文字:与上一个选区同一行的空光标不再复制一遍(VSCode getPlainTextToCopy 按 prevModelLineNumber 跳过)
      if (line.number !== prevLine) {
        pieces.push(outputFilter(state, line.text) + eol);
        wholeLine.push(true);
      }
      // 剪切范围照算(VSCode cut 不跳过:每个空光标都算整行删除、更新上一刀,重叠的由 dropOverlappingLosers 丢掉)
      let cut: { from: number; to: number };
      if (line.number < doc.lines) cut = { from: line.from, to: doc.line(line.number + 1).from };
      else if (line.number > 1 && lastCutEndLine !== line.number) cut = { from: doc.line(line.number - 1).to, to: line.to };
      else cut = { from: line.from, to: line.to };
      lastCutEndLine = doc.lineAt(cut.to).number;
      if (cut.to > cut.from) cutRanges.push(cut);
    }
    prevLine = line.number;
  }
  // 空光标整行删除范围可能盖住同一行 / 相邻的选区 → 重叠的两个删除丢掉序号较大的那个(VSCode _getLoserCursorMap;不合并)
  const kept = dropOverlappingLosers(cutRanges).sort((a, b) => a.from - b.from);
  let htmlRange: { from: number; to: number } | null = null;
  if (ranges.length === 1) {
    const r = ranges[0]!;
    htmlRange = r.empty ? { from: doc.lineAt(r.head).from, to: doc.lineAt(r.head).to } : { from: r.from, to: r.to };
  }
  // 整行段已带换行 → 与下一段直接相接(VSCode 再用换行拼接,外部粘贴多出空行;刻意不照搬);其余段间用换行
  let text = '';
  pieces.forEach((p, i) => {
    if (i > 0 && !wholeLine[i - 1]) text += eol;
    text += p;
  });
  return {
    text,
    meta: { version: 1, linewise, multicursorText: pieces.length > 1 ? pieces : null, mode },
    cutRanges: kept,
    htmlRange,
  };
}

/** 解析剪贴板里的编辑器元数据;缺失 / 非法 / 版本不符 → null。 */
export function parseEditorClipboardMeta(raw: string): EditorClipboardMeta | null {
  if (raw === '') return null;
  try {
    const v = JSON.parse(raw) as Partial<EditorClipboardMeta> | null;
    if (!v || typeof v !== 'object' || v.version !== 1) return null;
    const multi = Array.isArray(v.multicursorText) && v.multicursorText.every((s) => typeof s === 'string')
      ? v.multicursorText
      : null;
    return {
      version: 1,
      linewise: v.linewise === true,
      multicursorText: multi,
      mode: typeof v.mode === 'string' ? v.mode : null,
    };
  } catch {
    return null;
  }
}

function inputFilter(state: EditorState, text: string): string {
  for (const filter of state.facet(EditorView.clipboardInputFilter)) text = filter(text, state);
  return text;
}

/** 多光标分配(VSCode _distributePasteToCursors):段数 = 光标数 → 逐个;否则非整行时按行拆(先去掉末尾一个换行)。 */
function distribute(text: string, ranges: readonly SelectionRange[], meta: EditorClipboardMeta | null, linewise: boolean): readonly string[] | null {
  if (ranges.length === 1) return null;
  if (meta?.multicursorText && meta.multicursorText.length === ranges.length) return meta.multicursorText;
  if (linewise) return null;
  let t = text;
  if (t.endsWith('\n')) t = t.slice(0, -1);
  if (t.endsWith('\r')) t = t.slice(0, -1);
  const lines = t.split(/\r\n|\r|\n/);
  return lines.length === ranges.length ? lines : null;
}

/** 粘贴的事务(纯函数):整行标记 + 光标都无选区 → 插到各光标所在行上方;多光标按段分配;其余替换选区。前后断开撤销。 */
export function editorPasteTransaction(state: EditorState, rawText: string, meta: EditorClipboardMeta | null): TransactionSpec {
  const text = inputFilter(state, rawText);
  const ranges = state.selection.ranges;
  const linewise = meta?.linewise === true && ranges.every((r) => r.empty);
  const pieces = distribute(text, ranges, meta, linewise);
  let spec: TransactionSpec;
  if (linewise) {
    const withBreak = (t: string): string => (/(\r\n|\r|\n)$/.test(t) ? t : t + state.lineBreak);
    // 逐段分配时同一行上的几个光标:各自的段按光标顺序拼在该行上方一起插入(此前只插第一个光标的段,其余静默丢弃)
    const byLine = new Map<number, string>();
    if (pieces) {
      ranges.forEach((r, i) => {
        const from = state.doc.lineAt(r.head).from;
        byLine.set(from, (byLine.get(from) ?? '') + withBreak(pieces[i]!));
      });
    }
    let lastLine = -1;
    spec = state.changeByRange((range) => {
      const line = state.doc.lineAt(range.head);
      if (line.from === lastLine) return { range };
      lastLine = line.from;
      const insert = pieces ? byLine.get(line.from)! : withBreak(text);
      const len = state.toText(insert).length;
      return { changes: { from: line.from, insert }, range: EditorSelection.cursor(range.head + len) };
    });
  } else if (pieces) {
    let index = 0;
    spec = state.changeByRange((range) => {
      const insert = pieces[index++]!;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.cursor(range.from + state.toText(insert).length),
      };
    });
  } else {
    spec = state.replaceSelection(text);
  }
  return { ...spec, userEvent: 'input.paste', scrollIntoView: true, annotations: isolateHistory.of('full') };
}

export interface EditorClipboardOptions {
  /** 复制时是否带语法高亮 HTML(设置 editor.copyWithSyntaxHighlighting;每次复制时读)。 */
  readonly copyWithSyntaxHighlighting: () => boolean;
}

function onCopy(view: EditorView, event: ClipboardEvent, opts: EditorClipboardOptions): boolean {
  const data = event.clipboardData;
  if (!data) return false;
  const copy = editorCopyData(view.state);
  if (copy.text === '' && !copy.meta.linewise) return false;
  const html =
    copy.htmlRange && copy.meta.mode !== null && copy.text.length < COPY_HTML_MAX_TEXT && opts.copyWithSyntaxHighlighting()
      ? copyHtmlFromView(view, copy.htmlRange.from, copy.htmlRange.to)
      : null;
  data.clearData();
  data.setData('text/plain', copy.text);
  if (html !== null) data.setData('text/html', html);
  data.setData(EDITOR_CLIPBOARD_MIME, JSON.stringify(copy.meta));
  if (event.type === 'cut' && !view.state.readOnly && copy.cutRanges.length > 0) {
    view.dispatch({
      changes: copy.cutRanges,
      scrollIntoView: true,
      userEvent: 'delete.cut',
      annotations: isolateHistory.of('full'),
    });
  }
  return true;
}

function onPaste(view: EditorView, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data || view.state.readOnly) return false;
  const text = data.getData('text/plain') || data.getData('text/uri-list');
  if (text === '') return false; // 只有文件 / 图片等:交给后面的处理(Markdown 粘贴图片)与 CodeMirror
  view.dispatch(editorPasteTransaction(view.state, text, parseEditorClipboardMeta(data.getData(EDITOR_CLIPBOARD_MIME))));
  return true;
}

/**
 * 剪贴板事件发生时焦点不在该编辑器(editorRoot 内):焦点已移到 tab / 树行 / Modal 按钮,或点了 user-select:none 的元素,
 * DOM 选区仍留在编辑器里 —— Chromium 把 copy / cut / paste 派发给选区所在的可编辑元素。调用方此时阻止该事件(不复制 / 剪切 /
 * 粘贴编辑器内容;阻止默认后剪贴板只写入空数据 = 不变)。VSCode 编辑器剪贴板只在编辑器 hasTextFocus() 时执行,否则对焦点元素
 * 原生执行(src/vs/editor/contrib/clipboard/browser/clipboard.ts);焦点元素不可编辑 → 无作用。按所在文档(popout 子窗同)的
 * activeElement 判断,不看窗口是否获焦(document.hasFocus)。
 */
export function lacksClipboardFocus(editorRoot: Element): boolean {
  const active = editorRoot.ownerDocument.activeElement;
  return active === null || !editorRoot.contains(active);
}

/**
 * 复制 / 剪切 / 粘贴处理(Prec.lowest:排在其它扩展的粘贴处理之后 —— 如 Markdown 粘贴图片;仍先于 CodeMirror 内建处理)。
 * 不判断 DOM 选区是否在本编辑器内:CodeMirror 内建处理那一判断是为嵌在 ProseMirror 里的情形,CodeEditor 不嵌套。
 * 编辑区没有焦点时(见 lacksClipboardFocus)最先截下(Prec.highest;返回 true = 阻止默认、不再交给其它处理)。
 */
export function editorClipboard(opts: EditorClipboardOptions): Extension {
  const unfocused = (_event: ClipboardEvent, view: EditorView): boolean => lacksClipboardFocus(view.contentDOM);
  return [
    Prec.highest(EditorView.domEventHandlers({ copy: unfocused, cut: unfocused, paste: unfocused })),
    Prec.lowest(
      EditorView.domEventHandlers({
        copy: (event, view) => onCopy(view, event, opts),
        cut: (event, view) => onCopy(view, event, opts),
        paste: (event, view) => onPaste(view, event),
      }),
    ),
  ];
}
