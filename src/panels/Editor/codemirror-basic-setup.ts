// CodeEditor 用的 basicSetup:CodeMirror 的 basicSetup 去掉与 VSCode 键位冲突的查找键(codemirror 包的文档即建议按需改写它)。
// - Mod-Alt-g(⌘⌥G / Ctrl+Alt+G)= CodeMirror 自带的「转到行」小面板 → 去掉:转到行是工作台命令 workbench.action.gotoLine(⌃G,
//   经 Quick Open `:`),两套入口行为不一致;
// - Alt-ArrowLeft / Alt-ArrowRight(Windows / Linux 上 = 按语法跳)→ 只在 mac 保留(mac 上本就是 ⌃← / ⌃→):Windows / Linux 的
//   Alt+← / Alt+→ 归后退 / 前进(workbench.action.navigateBack / navigateForward;BDD: src/__tests__/editor-navigation-history/)。
//   其 Shift 变体(按语法选择:mac ⌃⇧← / ⌃⇧→,其它 ⇧Alt+← / ⇧Alt+→)去掉:VSCode 里这两组键是扩展 / 收缩选区
//   (editor.action.smartSelect.*,经注册表分发;BDD: src/__tests__/editor-language-commands/)。
// - 改由命令注册表分发的文本编辑命令(切换注释 / 移动行 / 选中行 / 折叠 …,ROUTED_KEYMAP_COMMANDS)→ 去掉其键:快捷键页可改键 /
//   解绑,按键经全局分发(when: editorTextFocus)执行;键表里留着就会抢先执行、改键无效。查找 ⌘F、查找下一个 / 上一个
//   ⌘G / ⇧⌘G / F3 / ⇧F3 同样去掉(when: editorFocus,查找面板里也经注册表;Windows / Linux 的 Ctrl+G 归转到行,
//   查找下一个是 F3,见 editor-text-commands)。Esc 关闭查找面板留在键表。
// - 按组移动 / 选择 / 删除(mac ⌥← / ⌥→ / ⌥⌫ / ⌥⌦,其它 Ctrl+…)→ 换成 VSCode 按词的同名键命令,双击选词同样按词
//  (codemirror-word-operations;BDD: src/__tests__/editor-word-navigation/)。
// - mac ⌘⌫ / ⌘⌦(按视觉行删到行首 / 行尾)→ 换成 VSCode deleteAllLeft / deleteAllRight(codemirror-line-operations;
//   BDD: src/__tests__/editor-text-commands/)。
// - ↓ / ↑ / PageDown / PageUp 有选区(不扩选)时从选区终点 / 起点照常移动(VSCode moveDown / moveUp;CodeMirror 只收成光标)
//  (codemirror-vertical-move;BDD: src/__tests__/editor-text-commands/)。
// - mac ⌃T(CodeMirror transposeChars)→ 换成 VSCode transposeLetters(codemirror-transpose;BDD: src/__tests__/editor-text-commands/)。
// - ⇧⌫ / mac ⌃H / ⌃⌫ 同 ⌫ 成对删除、mac ⌃O(CodeMirror splitLine)同回车自动缩进:由 codemirror-core-editing-keys 以 Prec.high 覆盖。
// - 切换「Tab 移动焦点」:mac ⌃⇧M / ⇧⌥M、其它 ⌃M 处理并播报,basicSetup 的同命令绑定去掉(其 mac Shift-Alt-m 在真实键盘上
//   匹配不上;codemirror-tab-focus-mode;BDD: src/__tests__/keyboard-focus-parity/)。
// - 鼠标多光标修饰键对齐 VSCode(editor.multiCursorModifier 默认 alt):⌥ 单击添加光标(⌥ 拖动添加一段选区),⌘ / Ctrl 单击不再
//   加光标(留给打开链接);列选择改为 ⇧⌥ 拖动(CodeMirror 默认 ⌥ 拖动,会把 ⌥ 单击当成单点列选择、清掉其它光标);去掉按住 ⌥
//   显示十字光标(那是 CodeMirror 列选择的提示,VSCode 没有)。BDD: src/__tests__/editor-mouse-multicursor/
// 只改 basicSetup 里那一份键表与列选择,其余扩展原样;用公开 API(EditorState.facet)按元素找出它们(键表含 gotoLine、列选择提供
// mouseSelectionStyle),不依赖数组下标;十字光标是紧随列选择的配套元素(codemirror 包的固定搭配,另以 contentAttributes 核对)。
// BDD: src/__tests__/editor-goto-line/、src/__tests__/editor-navigation-history/、src/__tests__/editor-text-commands/、
// src/__tests__/editor-find-keybindings/、src/__tests__/editor-line-number-select/

import { basicSetup } from 'codemirror';
import { EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap, type Command, type KeyBinding } from '@codemirror/view';
import { columnSelection } from './codemirror-column-select';
import { dragDropGuard } from './codemirror-drag-drop-guard';
import { multiCursorLimit } from './codemirror-multi-cursor-limit';
import { gotoLine } from '@codemirror/search';
import {
  cursorSyntaxLeft,
  cursorSyntaxRight,
  deleteCharForward,
  deleteGroupForward,
  deleteLineBoundaryBackward,
  deleteLineBoundaryForward,
  deleteToLineEnd,
  history,
  historyField,
  isolateHistory,
  redo,
  redoSelection,
  transposeChars,
  undo,
  undoSelection,
} from '@codemirror/commands';
import { cursorUndo, cursorUndoStacks } from './codemirror-cursor-undo';
import { redoSelectionExtension, redoWithEditSelection } from './codemirror-redo-selection';
import { transposeLetters } from './codemirror-transpose';
import { acceptCompletion, autocompletion, pickedCompletion } from '@codemirror/autocomplete';
import { bracketMatching } from '@codemirror/language';
import { bracketMatchingHighlight } from './codemirror-bracket-matching';
import { isCodeMirrorActiveLineGutter, mainCursorLineGutter } from './codemirror-active-line-gutter';
import { ROUTED_KEYMAP_COMMANDS } from './codemirror-text-commands';
import { lineNumberSelect } from './codemirror-line-number-select';
import { unicodeHighlight } from './codemirror-unicode-highlight';
import { editorClipboard } from './codemirror-clipboard';
import { bracketEnterIndent, electricCloseBracket, markerAndIndentFolding } from './codemirror-language-config';
import { autoClosing } from './codemirror-auto-closing';
import { coreEditingKeys } from './codemirror-core-editing-keys';
import { getStoredSettingValue, useSettingsValuesStore } from '@/plugins/settings/values-store';
import { editorContentLang } from '@/i18n/system-language';
import {
  EDITOR_BRACKET_PAIR_COLORIZATION,
  EDITOR_COLOR_DECORATORS,
  EDITOR_COPY_WITH_SYNTAX_HIGHLIGHTING,
} from '@/plugins/settings/core-setting-specs';
import { bracketPairColorization } from './codemirror-bracket-colorization';
import { colorDecorators } from './codemirror-color-decorators';
import { historyCompartment, undoHistoryExtension } from './codemirror-undo-history';
import { asDeleteRight, undoStops } from './codemirror-undo-stops';
import { isCodeMirrorSelectionMatch, selectionMatchHighlight } from './codemirror-selection-match';
import { deleteWordRight, doubleClickWordSelect, withVscodeWordCommands } from './codemirror-word-operations';
import { deleteAllLeft, deleteAllRight } from './codemirror-line-operations';
import { withVscodeVerticalMove } from './codemirror-vertical-move';
import { lintPanelFocus } from './codemirror-lint-panel';
import { compositionCompletionGuard } from './codemirror-completion-composition';
import { multiCursorSnippetCompletion } from './codemirror-snippet-multicursor';
import { editorCommandKeysFirst, tabFocusModeToggle, withoutTabFocusModeKeys } from './codemirror-tab-focus-mode';

/** 去掉 CodeMirror 自带的转到行小面板(纯函数;其余绑定原样返回)。 */
export function withoutConflictingSearchKeys(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.filter((b) => b.run !== gotoLine);
}

/** Alt-ArrowLeft / Alt-ArrowRight 的按语法跳只在 mac(⌃← / ⌃→)保留;按语法选择(Shift 变体)让给扩展 / 收缩选区(纯函数)。 */
export function withoutAltArrowSyntaxKeys(bindings: readonly KeyBinding[]): KeyBinding[] {
  const out: KeyBinding[] = [];
  for (const b of bindings) {
    if ((b.run === cursorSyntaxLeft || b.run === cursorSyntaxRight) && b.key?.startsWith('Alt-')) {
      const { key: _key, shift: _shift, ...rest } = b;
      out.push(rest);
      continue;
    }
    out.push(b);
  }
  return out;
}

const FORWARD_DELETE_COMMANDS: ReadonlySet<Command> = new Set([
  deleteCharForward,
  deleteGroupForward,
  deleteWordRight,
  deleteLineBoundaryForward,
  deleteToLineEnd,
]);

/** 向右删除命令标成向右删(有选区时 Delete 删选区按 VSCode deleteRight 断撤销;BDD: src/__tests__/editor-undo-stops/)(纯函数)。 */
export function withForwardDeleteKind(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.map((b) => {
    const run = b.run && FORWARD_DELETE_COMMANDS.has(b.run) ? asDeleteRight(b.run) : undefined;
    const shift = b.shift && FORWARD_DELETE_COMMANDS.has(b.shift) ? asDeleteRight(b.shift) : undefined;
    if (!run && !shift) return b;
    return { ...b, ...(run ? { run } : {}), ...(shift ? { shift } : {}) };
  });
}

/**
 * mac 的 ⌘⌫ / ⌘⌦ / ⌃K(CodeMirror deleteLineBoundaryBackward / Forward、deleteToLineEnd:按视觉行、有选区只删选区)换成 VSCode deleteAllLeft /
 * deleteAllRight(codemirror-line-operations;这两个绑定只在 mac,其它平台 VSCode 同样无默认键)(纯函数)。
 */
export function withVscodeDeleteAllCommands(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.map((b) => {
    if (b.run === deleteLineBoundaryBackward) return { ...b, run: deleteAllLeft };
    // mac ⌃K(Emacs 键表 deleteToLineEnd:按视觉块的行尾,折叠首行上连折叠里藏着的行一起删)同 VSCode DeleteAllRightAction 的主键
    if (b.run === deleteLineBoundaryForward || b.run === deleteToLineEnd) return { ...b, run: deleteAllRight };
    return b;
  });
}

/** mac ⌃T(CodeMirror transposeChars:行尾把末字符与换行对调)换成 VSCode transposeLetters(codemirror-transpose)(纯函数)。 */
export function withVscodeTransposeLetters(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.map((b) => (b.run === transposeChars ? { ...b, run: transposeLetters } : b));
}

/** 重做键(CodeMirror historyKeymap 的 redo)换成选区用编辑完成时选区的同款(codemirror-redo-selection)(纯函数)。 */
export function withEditSelectionRedo(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.map((b) => (b.run === redo ? { ...b, run: redoWithEditSelection } : b));
}

/** 去掉改由命令注册表分发的命令的键(纯函数)。 */
export function withoutRoutedTextCommandKeys(bindings: readonly KeyBinding[]): KeyBinding[] {
  return bindings.filter((b) => !(b.run && ROUTED_KEYMAP_COMMANDS.has(b.run)));
}

function bindingsOf(ext: Extension): readonly KeyBinding[] {
  return EditorState.create({ extensions: ext }).facet(keymap).flat();
}

/** VSCode multiCursorModifier = alt:⌥ 单击 / 拖动添加光标 / 选区;⇧⌥ 拖动列选择。 */
const addsSelectionRange = (e: MouseEvent): boolean => e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey;
const isColumnSelectDrag = (e: MouseEvent): boolean => e.button === 0 && e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey;

/** 当前这次指针选择是否 ⌥ 单击 / 拖动添加选区(mousedown 时记下;同一时刻只有一次指针选择)。 */
let pointerAddsRange = false;

/**
 * ⌥ 单击 / 拖动添加的光标排在后面,主光标仍是原来的(VSCode CursorsController 新光标追加、primary 不变:Esc 回到原光标、
 * 状态栏显示原光标位置)。CodeMirror 的 addRange 把新选区设为主选区 → 这次指针选择的事务里原主选区仍在 → 改回它为主选区。
 */
export const keepPrimaryOnPointerAdd: Extension = [
  EditorView.domEventHandlers({
    mousedown(e) {
      pointerAddsRange = e.button === 0 && addsSelectionRange(e);
      return false;
    },
  }),
  EditorState.transactionFilter.of((tr) => {
    if (!pointerAddsRange || !tr.selection || !tr.isUserEvent('select.pointer')) return tr;
    const prevMain = tr.startState.selection.main;
    const { ranges, mainIndex } = tr.selection;
    const index = ranges.findIndex((r) => r.anchor === prevMain.anchor && r.head === prevMain.head);
    if (index < 0 || index === mainIndex) return tr;
    return [tr, { selection: EditorSelection.create(ranges, index), sequential: true }];
  }),
];

/**
 * 单击 / ⇧ 单击 / 双击 / 三击按下后选区变了 → 主光标最小滚动露出(VSCode mouseHandler 按下时 _dispatchMouse(…, Minimal) → MoveTo 等
 * revealAllCursors;⌥ 单击加光标走 CreateCursor 不滚)。CodeMirror 指针选择不带 scrollIntoView:点只露出一半的底部行不滚。只管按下
 * 这一刻(CodeMirror 在同一个 mousedown 里派发选区,微任务里已落定);拖动中由 CodeMirror 自动滚动。
 */
export const revealOnPointerDown: Extension = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (e.button !== 0 || addsSelectionRange(e)) return false;
    const before = view.state.selection;
    queueMicrotask(() => {
      const { selection } = view.state;
      if (!view.dom.isConnected || selection.eq(before)) return;
      view.dispatch({ effects: EditorView.scrollIntoView(selection.main.head) });
    });
    return false;
  },
});

const multiCursorMouse: Extension = [
  EditorView.clickAddsSelectionRange.of(addsSelectionRange),
  revealOnPointerDown,
  columnSelection(isColumnSelectDrag), // 列选择规则照 VSCode columnSelect(短行跳过、锚点 / 主光标在起始行)
  keepPrimaryOnPointerAdd,
  dragDropGuard, // 文本拖放落在被拖选区上不执行(VSCode _onEditorMouseDrop)
  multiCursorLimit, // 选区数超过上限截断并提示(VSCode multiCursorLimit;所有加光标入口)
];

/** 是否 basicSetup 的列选择(rectangularSelection:唯一提供 mouseSelectionStyle 的元素)。 */
function isRectangularSelection(ext: Extension): boolean {
  return EditorState.create({ extensions: ext }).facet(EditorView.mouseSelectionStyle).length > 0;
}

// basicSetup 的 bracketMatching():[配置, 模块常量(插件 + 主题)],按后者的同一性认出。
const CM_BRACKET_MATCHING_UNIQUE = (bracketMatching() as readonly Extension[])[1];
function isCodeMirrorBracketMatching(ext: Extension): boolean {
  return Array.isArray(ext) && ext.length === 2 && ext[1] === CM_BRACKET_MATCHING_UNIQUE;
}

// basicSetup 的撤销历史(history())放在 historyCompartment 里,以便清空(codemirror-undo-history)。
function isHistory(ext: Extension): boolean {
  return EditorState.create({ extensions: ext }).field(historyField, false) !== undefined;
}

/** basicSetup 的列选择 + 十字光标换成 multiCursorMouse,其余元素原样(纯函数)。 */
function withMultiCursorMouse(parts: readonly Extension[]): Extension[] {
  const out: Extension[] = [];
  for (let i = 0; i < parts.length; i++) {
    const ext = parts[i]!;
    if (isRectangularSelection(ext)) {
      // 紧随其后的是配套的 crosshairCursor(按住 ⌥ 显示十字光标,只提供 contentAttributes;codemirror 包 basicSetup 的固定搭配)
      const next = parts[i + 1];
      if (next !== undefined && EditorState.create({ extensions: next }).facet(EditorView.contentAttributes).length > 0) i++;
      out.push(multiCursorMouse);
      continue;
    }
    out.push(ext);
  }
  return out;
}

/** 键表里有 toggleTabFocusMode 时换成去掉它的键表(唯一切换入口是 tabFocusModeToggle),其余扩展原样。 */
function withoutTabFocusModeKeymap(ext: Extension): Extension {
  const bindings = bindingsOf(ext);
  const kept = withoutTabFocusModeKeys(bindings);
  return kept.length === bindings.length ? ext : keymap.of(kept);
}

const CM_HISTORY_COMMANDS: ReadonlySet<Command> = new Set([undo, redo, undoSelection, redoSelection]);

/** 键表里有 CodeMirror 撤销历史命令(historyKeymap)或 toggleTabFocusMode 时换成去掉它们的键表,其余扩展原样。 */
function withoutHistoryAndTabFocusKeymap(ext: Extension): Extension {
  const bindings = bindingsOf(ext);
  const kept = withoutTabFocusModeKeys(bindings).filter((b) => !(b.run && CM_HISTORY_COMMANDS.has(b.run)));
  return kept.length === bindings.length ? ext : keymap.of(kept);
}

const swallowKey: Command = () => true;

/**
 * 代码块的撤销 / 重做只走 ProseMirror 历史(Crepe 代码块键表的 Mod-z / Shift-Mod-z / Mod-y):CodeMirror 自己的 history() 与
 * historyKeymap 去掉 —— 它把用户输入与 ProseMirror 撤销同步回来的修改都记成可撤销步骤,ProseMirror 撤销到头后 ⌘Z 落到它,
 * 撤销「上一次撤销的同步」、插回旧文本并转发成新编辑(清掉重做栈)。ProseMirror 无可撤销 / 重做时这些键吞掉(VSCode 栈到底无操作;
 * 不落到浏览器原生撤销)。⌘U 换成只撤销光标的 cursorUndo(同 CodeEditor;CodeMirror undoSelection 依赖它的历史,且会连文字一起撤)。
 * BDD: src/__tests__/editor-undo-stops/
 */
const codeBlockHistoryKeys: Extension = [
  Prec.low(
    keymap.of([
      { key: 'Mod-z', run: swallowKey },
      { key: 'Shift-Mod-z', run: swallowKey },
      { key: 'Mod-y', run: swallowKey },
    ]),
  ),
  cursorUndoStacks,
  keymap.of([{ key: 'Mod-u', run: cursorUndo, preventDefault: true }]),
];

// 补全列表开着时 Tab 接受选中项(VSCode suggestController acceptSelectedSuggestion 主键 Tab;上游 completionKeymap 只绑 Enter,
// Tab 落到编辑器整行缩进并关掉列表)。列表没开 / 无选中项 → false,照旧缩进 / 片段跳格。BDD: src/__tests__/editor-completion-keys/
const tabAcceptsCompletion: Extension = Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }]));

// 组字期间不弹补全、多光标片段补全同 CodeEditor(BDD: src/__tests__/editor-completion-ime/、src/__tests__/editor-snippet-multicursor/)
const markdownCodeBlockBasicSetup: Extension = [
  compositionCompletionGuard,
  multiCursorSnippetCompletion,
  tabFocusModeToggle,
  // 补全开着时 Tab 接受(同 CodeEditor;否则 Crepe 的 indentWithTab 缩进整行)
  tabAcceptsCompletion,
  codeBlockHistoryKeys,
  withMultiCursorMouse(basicSetup as readonly Extension[])
    .filter((ext) => !isHistory(ext))
    .map(withoutHistoryAndTabFocusKeymap),
];

/**
 * Markdown 代码块(Crepe 的 CodeMirror 特性把 codemirror 包的 basicSetup 原样放进代码块扩展列表):其中的 basicSetup 换成鼠标多光标
 * 修饰键同 CodeEditor 的版本(其余扩展由 code-editor-theme 的 markdownCodeBlockTheme 叠加替换)。BDD: src/__tests__/editor-mouse-multicursor/
 * Crepe 另在 basicSetup 前放一份 keymap.of(defaultKeymap.concat(indentWithTab)),其中的 Ctrl-m / Shift-Alt-m → toggleTabFocusMode
 * 同样去掉(否则用户改绑 ⌃M 时 tabFocusModeToggle 让出、这份键表静默切换;BDD: src/__tests__/keyboard-focus-parity/)。
 * basicSetup 的撤销历史与其键表去掉,撤销只走 ProseMirror(见 codeBlockHistoryKeys)。
 */
export function withCodeBlockBasicSetup(extensions: readonly Extension[]): Extension[] {
  return extensions.map((ext) => (ext === basicSetup ? markdownCodeBlockBasicSetup : withoutTabFocusModeKeymap(ext)));
}

/** 换掉 basicSetup 的 history()(并列再装一份会让 beforeinput 的 historyUndo 处理两次)。 */
const unlimitedUndoHistory = history({ minDepth: Number.POSITIVE_INFINITY });

function buildBasicSetup(): Extension {
  const parts = withMultiCursorMouse(basicSetup as readonly Extension[]);
  // 须排在 basicSetup(其中补全键表同为 Prec.highest)之前
  const out: Extension[] = [
    editorCommandKeysFirst,
    readOnlyCompletionTriggerGuard,
    tabAcceptsCompletion,
    typingCompletionDelay,
    compositionCompletionGuard,
    tabFocusModeToggle,
  ];
  for (let i = 0; i < parts.length; i++) {
    const ext = parts[i]!;
    if (ext === multiCursorMouse) {
      out.push(ext);
      continue;
    }
    if (isHistory(ext)) {
      // 重做后选区用编辑完成时的选区(VSCode afterCursorState;BDD: src/__tests__/editor-undo-stops/)
      // 撤销栈不限步数(VSCode undoRedoService 无上限;history() 默认 minDepth 100,更早的修改被丢、撤不回打开时的内容)
      out.push(historyCompartment.of(undoHistoryExtension([unlimitedUndoHistory, redoSelectionExtension])));
      continue;
    }
    // 括号匹配高亮换成线性时间的同款(CodeMirror 的向左找配对在长列表里平方级;BDD: src/__tests__/editor-bracket-matching/)
    if (isCodeMirrorBracketMatching(ext)) {
      out.push(bracketMatchingHighlight);
      continue;
    }
    // 选区高亮换成按原文匹配的同款(CodeMirror 的按 NFKD:选中 e 会高亮 é;BDD: src/__tests__/editor-occurrences-highlight/)
    if (isCodeMirrorSelectionMatch(ext)) {
      out.push(selectionMatchHighlight());
      continue;
    }
    // 当前行号只标主光标行(VSCode lineNumbers.ts;BDD: src/__tests__/code-editor-theme/)
    if (isCodeMirrorActiveLineGutter(ext)) {
      out.push(mainCursorLineGutter);
      continue;
    }
    const bindings = bindingsOf(ext);
    out.push(
      bindings.some((b) => b.run === gotoLine)
        ? keymap.of(
            withEditSelectionRedo(
              withForwardDeleteKind(
                withVscodeTransposeLetters(
                  withVscodeDeleteAllCommands(
                    withVscodeVerticalMove(
                      withVscodeWordCommands(
                        withoutRoutedTextCommandKeys(
                          withoutAltArrowSyntaxKeys(withoutTabFocusModeKeys(withoutConflictingSearchKeys(bindings))),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          )
        : ext,
    );
  }
  // 双击选词 / 双击拖动按 VSCode wordSeparators(同 ⌥← / ⌥→;BDD: src/__tests__/editor-word-navigation/)
  out.push(doubleClickWordSelect);
  // #region 标记折叠;语言无语法树折叠(旧式模式 / 纯文本)时按缩进折叠(VSCode 无折叠提供程序时同样如此;BDD: src/__tests__/editor-language-config/)
  out.push(markerAndIndentFolding);
  // 语言给不出缩进(旧式模式 / Markdown / 纯文本)时回车按括号缩进(VSCode onEnter brackets;BDD: src/__tests__/editor-language-config/)
  out.push(bracketEnterIndent);
  // 行首(只有空白)键入右括号对齐到匹配左括号所在行的缩进(VSCode electric character;BDD: src/__tests__/editor-language-config/)
  out.push(electricCloseBracket);
  // 单击 / 拖动 / ⇧ 单击行号选整行(VSCode 同;BDD: src/__tests__/editor-line-number-select/)
  out.push(lineNumberSelect);
  // 不可见 / 双向控制字符补全 + 同形字加框(VSCode renderControlCharacters / unicodeHighlight;BDD: src/__tests__/editor-unicode-highlight/)
  out.push(unicodeHighlight);
  // 内容区 lang 跟系统语言(繁体中文系统下 zh-TW 等:繁体字形与标点位置);其它系统不设、继承界面语言(BDD: src/__tests__/editor-system-language/)
  out.push(
    EditorView.contentAttributes.of(() => {
      const lang = editorContentLang();
      return lang === null ? null : { lang };
    }),
  );
  // 无选区复制 / 剪切整行带换行 + 编辑器元数据(跨窗口粘贴仍整行插到上方)、带语法高亮的 HTML、粘贴前后断开撤销
  //(VSCode emptySelectionClipboard / copyWithSyntaxHighlighting;BDD: src/__tests__/editor-clipboard/)
  out.push(
    editorClipboard({
      copyWithSyntaxHighlighting: () => getStoredSettingValue(EDITOR_COPY_WITH_SYNTAX_HIGHLIGHTING.id) !== false,
    }),
  );
  // 括号对着色 / CSS 颜色色块与取色器(VSCode editor.bracketPairColorization.enabled / editor.colorDecorators,默认开;改设置即时生效)
  //(BDD: src/__tests__/editor-bracket-colorization/、src/__tests__/editor-color-decorators/)
  out.push(bracketPairColorization(booleanSetting(EDITOR_BRACKET_PAIR_COLORIZATION.id)));
  out.push(colorDecorators(booleanSetting(EDITOR_COLOR_DECORATORS.id)));
  out.push(completionUndoStops);
  // 多光标接受片段补全:各前缀相同的光标处都展开、跳转位同步(VSCode SnippetSession;BDD: src/__tests__/editor-snippet-multicursor/)
  out.push(multiCursorSnippetCompletion);
  // 撤销断点按编辑类型:输入 / 删除不合成一步,行命令等其它编辑各自一步(VSCode;BDD: src/__tests__/editor-undo-stops/)
  out.push(undoStops);
  // 自动闭合的「光标后字符」与有选区时包裹(VSCode autoCloseBefore / surroundingPairs;BDD: src/__tests__/editor-auto-closing/)
  out.push(autoClosing);
  // ⇧⌫ / mac ⌃H / ⌃⌫ 同 ⌫ 成对删除自动补上的括号、mac ⌃O 同回车自动缩进(VSCode deleteLeft / lineBreakInsert;
  // BDD: src/__tests__/editor-auto-closing/、src/__tests__/editor-text-commands/)
  out.push(coreEditingKeys);
  // 诊断面板(⇧⌘M)点 × 关闭后焦点回编辑器、列表获焦时 ⇧⌘M 关闭(BDD: src/__tests__/editor-language-commands/)
  out.push(lintPanelFocus);
  return out;
}

// 只读视图不弹补全(VSCode editor.action.triggerSuggest 的 precondition 含 writable;冲突比较左侧、搜索编辑器结果):补全扩展
// 自带键表(⌃Space,mac 另有 ⌥` / ⌥I)的 startCompletion 不判只读,在它之前挡下(⌘I 等经命令注册表的入口由 WRITABLE_ONLY 挡)。
// BDD: src/__tests__/editor-save-conflict-compare/
const blockInReadOnly: Command = (view) => view.state.readOnly;
const readOnlyCompletionTriggerGuard: Extension = Prec.highest(
  keymap.of([
    { key: 'Ctrl-Space', run: blockInReadOnly },
    { mac: 'Alt-`', run: blockInReadOnly },
    { mac: 'Alt-i', run: blockInReadOnly },
  ]),
);

// 键入后重查补全源的延迟取 VSCode editor.quickSuggestionsDelay 默认 10ms(CodeMirror 默认 100ms):有补全源在重查时整个列表停用、
// 回车换行而不接受(如 html 正文里 html 补全源每键重查、与 Emmet 项同列),停用时长即此延迟。BDD: src/__tests__/editor-emmet/
// interactionDelay 0:列表一出现 Enter / Tab 就能接受(VSCode acceptSelectedSuggestion 只看列表可见、有选中项,没有时间窗;
// CodeMirror 默认弹出后 75ms 内不接受 —— 回车落成换行、Tab 落成缩进)
const typingCompletionDelay: Extension = autocompletion({ activateOnTypingDelay: 10, interactionDelay: 0 });

// 接受补全(含片段 / Emmet 补全项)前后断开撤销(VSCode SuggestController 插入前后 pushUndoStop):否则 500ms 内接着输入与补全
// 合成一步,⌘Z 连补全一起撤掉。上游 @codemirror/autocomplete 接受补全的事务都带 pickedCompletion。BDD: src/__tests__/editor-completion-undo/
const completionUndoStops: Extension = EditorState.transactionExtender.of((tr) =>
  tr.annotation(pickedCompletion) === undefined ? null : { annotations: isolateHistory.of('full') },
);

/** 默认开的布尔设置:读取 + 变化订阅(只在该设置的值变了时回调)。 */
export function booleanSetting(id: string): { enabled: () => boolean; subscribe: (onChange: () => void) => () => void } {
  const enabled = (): boolean => getStoredSettingValue(id) !== false;
  return {
    enabled,
    subscribe: (onChange) => {
      let last = enabled();
      return useSettingsValuesStore.subscribe(() => {
        const next = enabled();
        if (next !== last) {
          last = next;
          onChange();
        }
      });
    },
  };
}

export const codeEditorBasicSetup: Extension = buildBasicSetup();
