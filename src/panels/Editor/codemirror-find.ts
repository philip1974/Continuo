// CodeMirror ⌘F 查找面板的补强(对齐 VSCode 查找控件 findWidget):匹配计数「当前 / 总数」与「无结果」(标红 + 读屏播报)、
// 替换快捷键(⌥⌘F / Ctrl+H;只在 Markdown 代码块的键表里,CodeEditor 经命令注册表)、选项切换(⌥⌘C / ⌥⌘W / ⌥⌘R,Windows / Linux 为 Alt+C / W / R;与在文件中查找 / 终端查找同一组,
// 见 src/lib/find-options)、查找框 ↑ / ↓ 历史、选项 / 按钮 tooltip(名称 + 快捷键)、
// ⌘F 带入选区 / 光标处单词(VSCode editor.find.seedSearchStringFromSelection 默认 always)、在选区中查找(⌥⌘L)、保留大小写
//(⌥⌘P)、选中所有匹配(⌥Enter;查找框里 ⇧⌘L)与全部替换(⌘⌥Enter)。
//
// 在选区中查找:范围存在 findScopeField(随编辑映射),经 SearchQuery 的 test 限定 —— 计数 / 高亮 / 下一个 / 替换 / 全部替换 / 选中
// 所有匹配都走同一个查询,自动只看范围内的匹配。默认面板提交查询时丢掉 test,findScopeSync 在每个设置查询的事务里补回;关闭面板清掉
// 范围(VSCode closeFindWidget)。
//
// 不自建面板(search({ createPanel })):@codemirror/search 不导出默认 SearchPanel,自建等于整段重写替换 / 只读 / 键盘
// scope / phrases 逻辑。这里保留默认面板,ViewPlugin 在面板上追加一个计数元素并挂查找框按键 —— 面板结构只依赖
// CodeMirror 自己也用的 `.cm-search` / `[main-field]` / `input[name=replace]`。选项复选框由默认面板随 setSearchQuery 自动同步;
// 复选框按共享顺序(Aa / ab / .*)移进查找框后的选项组,外观改为与终端 / 在文件中查找同款的 toggle(arrangeOptionToggles)。
// CodeEditor(代码文件 + Markdown 源码)与 Markdown 代码块(经 markdownCodeBlockTheme)共用。
// BDD: src/__tests__/editor-find-widget/
//
// Ported from codemirror/search (MIT, © Marijn Haverbeke and others; see LICENSE-3RD-PARTY.md):announceMatch、
// replacementFor(unquote + getReplacement)与 lastMatchIn(prevMatchInRange)照抄 / 移植自 @codemirror/search src/search.ts(其未导出)。
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):matchFind / startFindKeepFocus 移植自
// findController.ts 的 matchFindAction / CommonFindController._start;边输入边跳转的起点(FindWidget.startPos / commit)移植自
// findDecorations.ts 的 startPosition 与 findModel.ts 的 research(moveCursor);替换后的起点移植自 findModel.ts 的 replace()
//(setStartPosition)与 _executeEditorCommand(_ignoreModelContentChanged);组内换 tab 的 restoreGroupFind 移植自 findController.ts
// 的 onDidChangeModel;查找框 / 替换框 / 选项的 Tab 顺序(focusByTab)移植自 findWidget.ts 的 Tab / ⇧Tab 处理;「替换」的焦点规则
//(openReplacePanel)移植自 findController.ts 的 StartFindReplaceAction,替换框 mac ⌘Enter 全部替换移植自其 ReplaceAllAction 绑定;
// 正则替换文本的 $0 与 \r 规则移植自 replacePattern.ts 的 parseReplaceString。
//
// 非正则查询按 VSCode TextModelSearch 的语义匹配(转义后的 `u` 正则,不区分大小写加 `i`;按原文、不做 NFKD),见 literal-search。

import { foldedRanges } from '@codemirror/language';
import {
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  StateEffect,
  StateField,
  type ChangeDesc,
  CharCategory,
  type Extension,
  type SelectionRange,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  type DecorationSet,
  ViewPlugin,
  keymap,
  runScopeHandlers,
  type Command,
  type ViewUpdate,
} from '@codemirror/view';
import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  search,
  searchPanelOpen,
  setSearchQuery,
} from '@codemirror/search';
import { isImeComposing } from '@/design/ime';
import { regexSyntaxError } from '@/lib/search-query';
import { t } from '@/i18n';
import { FIND_OPTION_GLYPHS, FIND_OPTIONS, FIND_OPTIONS_GROUP_KEY, findOptionTooltip, type FindOption } from '@/lib/find-options';
import { hotkeyText, withHotkey } from '@/lib/hotkey-label';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { announceHistoryValue, editorFindHistory, formatFindCount, registerFindWidgetInput, type FindCountState } from './find-widget-model';
import { MatchScan } from './find-match-scan';
import { groupFindStates } from './editor-view-state-cache';
import { buildReplaceStringWithCasePreserved } from './find-preserve-case';
import { LiteralSearchQuery, RegexpSearchQuery, escapeRegExpCharacters, literalSearchHighlighter, searchWordCategorizer } from './literal-search';
import { isMultilineRegexSource } from './regex-multiline';
import { wordAtPosition } from './codemirror-word-operations';

type ToggleField = 'caseSensitive' | 'wholeWord' | 'regexp';

/** 改了字段的查询;非正则建成 LiteralSearchQuery(按 VSCode 语义匹配,见 literal-search)。 */
function withQuery(
  q: SearchQuery,
  patch: Partial<Pick<SearchQuery, 'search' | 'replace' | 'test' | 'literal' | ToggleField>>,
): SearchQuery {
  const config = {
    search: q.search,
    caseSensitive: q.caseSensitive,
    literal: q.literal,
    regexp: q.regexp,
    wholeWord: q.wholeWord,
    replace: q.replace,
    test: q.test,
    ...patch,
  };
  return config.regexp ? new RegexpSearchQuery(config) : new LiteralSearchQuery(config);
}

/** 翻转查找选项(复选框随默认面板的 setSearchQuery 同步)。面板未打开时不处理,按键照常传给别处。 */
export function toggleSearchOption(field: ToggleField): Command {
  return (view) => {
    if (!searchPanelOpen(view.state)) return false;
    const q = getSearchQuery(view.state);
    view.dispatch({ effects: setSearchQuery.of(withQuery(q, { [field]: !q[field] })) });
    return true;
  };
}

/** VSCode findController SEARCH_STRING_MAX_LENGTH:更长的选区不带入查找框。 */
const SEARCH_STRING_MAX_LENGTH = 524288;

/**
 * 选中所有匹配的上限:超过 1000 个不做(CodeMirror selectSelectionMatches 最多 1001 个;这里与多光标数量上限
 * codemirror-multi-cursor-limit 一致,最多 1000 个)。查找控件的选中全部与编辑区 ⇧⌘L(codemirror-occurrence-commands)共用。
 */
export const SELECT_ALL_MAX = 1000;

/**
 * 从选区带入的查找词(VSCode getSelectionSearchString 的 'single' 模式):主选区跨行 → 不带入;空选区 → 光标处单词(word 为 false
 * 时不带入,VSCode「替换」只带入非空选区);非空 → 选中文本(过长不带入)。
 */
export function selectionSearchString(state: EditorState, word: boolean): string | null {
  const sel = state.selection.main;
  if (state.doc.lineAt(sel.from).number !== state.doc.lineAt(sel.to).number) return null;
  if (sel.empty) {
    // VSCode getConfiguredWordAtPosition(按 wordSeparators,不按语言包 wordChars)
    const range = word ? wordAtPosition(state.doc, sel.head) : null;
    return range ? state.sliceDoc(range.from, range.to) : null;
  }
  return sel.to - sel.from < SEARCH_STRING_MAX_LENGTH ? state.sliceDoc(sel.from, sel.to) : null;
}

/**
 * 带入的文本写成查找词:正则模式转义元字符(VSCode escapeRegExpCharacters);非正则原样(查询一律 literal,`\` 不是转义前缀)。
 */
function seedSearchText(text: string, q: SearchQuery): string {
  return q.regexp ? escapeRegExpCharacters(text) : text;
}

/**
 * 打开查找面板。焦点不在查找框时按 VSCode 规则重设查找词:带入选区 / 单词(selectionSearchString),没有可带入的保留原查找词 ——
 * CodeMirror 的 openSearchPanel 自己只带入非空选区(跨行也带入,超过 100 字不带),这里统一覆盖。
 */
function openPanelSeeded(view: EditorView, word: boolean): void {
  const input = view.dom.querySelector<HTMLInputElement>('.cm-search [main-field]');
  if (input && input === view.root.activeElement) {
    openSearchPanel(view);
  } else {
    const prev = getSearchQuery(view.state);
    const seed = selectionSearchString(view.state, word);
    openSearchPanel(view);
    const next = withQuery(prev, { search: seed === null ? prev.search : seedSearchText(seed, prev) });
    if (!next.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(next) });
  }
  view.plugin(findWidgetPlugin)?.resetStart();
}

/**
 * 面板未打开时开始查找、焦点不动(VSCode MatchFindAction 的 controller.start:FindStartFocusAction.NoFocusChange;查找词为空时按
 * 'single' 带入选区 / 光标处单词,否则保留原查找词)。面板已打开时只重设起点(VSCode start 重建 findModel)。
 */
function startFindKeepFocus(view: EditorView): void {
  const prev = getSearchQuery(view.state);
  const seed = prev.search === '' ? selectionSearchString(view.state, true) : null;
  const next = seed === null ? prev : withQuery(prev, { search: seedSearchText(seed, prev) });
  const opening = !searchPanelOpen(view.state);
  const doc = view.dom.ownerDocument;
  const active = doc.activeElement;
  const editorFocused = view.hasFocus;
  // CodeMirror 打开面板时会按非空选区改查找词,下面统一改回 next
  if (opening) openSearchPanel(view);
  if (!next.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(next) });
  view.plugin(findWidgetPlugin)?.resetStart();
  if (!opening) return;
  // 默认面板挂载时全选查找框(会把焦点移进去):还给原焦点
  if (editorFocused) view.focus();
  else if (active instanceof HTMLElement && active !== doc.activeElement && active.isConnected) active.focus();
}

/**
 * 查找下一个 / 上一个(VSCode matchFindAction):面板开着就跳;没落到新匹配(面板关着、查找词为空、无匹配)→ 不移焦点地开始查找
 *(startFindKeepFocus)后再跳一次。
 */
function matchFind(view: EditorView, dir: 1 | -1): boolean {
  const run = (): boolean => {
    const before = view.state.selection;
    if (view.plugin(findWidgetPlugin)?.navigate(dir) === undefined) return false;
    return !view.state.selection.eq(before);
  };
  if (!run()) {
    startFindKeepFocus(view);
    run();
  }
  return true;
}

/**
 * 打开查找面板,聚焦并全选查找框(VSCode「查找」;菜单 / 命令面板执行时焦点也落到查找框)。焦点已在查找框时再按也全选
 *(VSCode 同;CodeMirror 的 openSearchPanel 此时不做任何事)。查找词按 VSCode seedSearchStringFromSelection 默认 always:
 * 单行选区带入选中文本,空选区带入光标处单词。
 */
export const openFindPanel: Command = (view) => {
  openPanelSeeded(view, true);
  const input = view.dom.querySelector<HTMLInputElement>('.cm-search [main-field]');
  if (input) {
    input.focus();
    input.select();
  }
  return true;
};

/**
 * 打开查找面板(VSCode「替换」;只带入非空单行选区)。焦点(VSCode StartFindReplaceAction):查找框已获焦、或主选区非空且在一行内
 *(带入了选区)→ 聚焦并全选替换框;否则(空选区、跨行选区)聚焦并全选查找框。只读文档不执行、不打开面板(VSCode
 * StartFindReplaceAction 只读时返回 false;键照样被替换命令占用,同 VSCode precondition editorFocus 成立)。
 */
export const openReplacePanel: Command = (view) => {
  if (view.state.readOnly) return false;
  const search = view.dom.querySelector<HTMLInputElement>('.cm-search [main-field]');
  const sel = view.state.selection.main;
  const toReplace =
    (!!search && search === view.root.activeElement) ||
    (!sel.empty && view.state.doc.lineAt(sel.from).number === view.state.doc.lineAt(sel.to).number);
  openPanelSeeded(view, false);
  const input = view.dom.querySelector<HTMLInputElement>(toReplace ? '.cm-search input[name="replace"]' : '.cm-search [main-field]');
  if (input) {
    input.focus();
    input.select();
  }
  return true;
};

// ── 在选区中查找(VSCode toggleFindInSelection ⌥⌘L / searchScope)──────────────────────────────────────────────────

interface ScopeRange {
  readonly from: number;
  readonly to: number;
}
type ScopeTest = NonNullable<SearchQuery['test']>;
interface FindScope {
  readonly ranges: readonly ScopeRange[];
  /** 本次开启范围专用的 test(每次开启新建:查询随之变化,计数 / 高亮重算)。 */
  readonly test: ScopeTest;
}

const setFindScope = StateEffect.define<FindScope | null>();

/** 范围按行整行显示(VSCode findScope 装饰 isWholeLine)。颜色见 code-editor-theme 的 .cm-findScope。 */
const scopeLine = Decoration.line({ class: 'cm-findScope' });

interface FindScopeValue extends FindScope {
  readonly deco: DecorationSet;
}

function withScopeLines(scope: FindScope, doc: Text): FindScopeValue {
  const starts = new Set<number>();
  for (const r of scope.ranges)
    for (let n = doc.lineAt(r.from).number, end = doc.lineAt(r.to).number; n <= end; n++) starts.add(doc.line(n).from);
  return { ...scope, deco: Decoration.set([...starts].map((from) => scopeLine.range(from)), true) };
}

const findScopeField = StateField.define<FindScopeValue | null>({
  create: () => null,
  update(value, tr) {
    let next: FindScope | null = value;
    let set = false;
    for (const e of tr.effects)
      if (e.is(setFindScope)) {
        next = e.value;
        set = true;
      }
    if (!next) return null;
    if (set) return withScopeLines(next, tr.newDoc);
    if (!tr.docChanged) return value;
    // 随编辑移动 / 伸缩(VSCode 装饰默认在边缘输入时扩展)
    const ranges = next.ranges.map((r) => ({ from: tr.changes.mapPos(r.from, -1), to: tr.changes.mapPos(r.to, 1) }));
    return withScopeLines({ ranges, test: next.test }, tr.newDoc);
  },
  provide: (f) => EditorView.decorations.from(f, (scope) => scope?.deco ?? Decoration.none),
});

function inScopeTest(): ScopeTest {
  return (_match, state, from, to) => {
    const scope = state.field(findScopeField, false);
    return !scope || scope.ranges.some((r) => from >= r.from && to <= r.to);
  };
}

/**
 * 选区 → 查找范围(VSCode toggleSearchScope + findModel.research):空选区不算;跨行选区止于下一行行首的退回上一行行尾,再扩成
 * 整行;单行选区保持原样。
 */
export function findScopeFromSelection(state: EditorState): ScopeRange[] {
  const { doc } = state;
  const out: ScopeRange[] = [];
  for (const r of state.selection.ranges) {
    if (r.empty) continue;
    const start = doc.lineAt(r.from);
    let end = doc.lineAt(r.to);
    let to = r.to;
    if (to === end.from && end.number > start.number) {
      end = doc.line(end.number - 1);
      to = end.to;
    }
    if (end.number > start.number) out.push({ from: start.from, to: end.to });
    else if (to > r.from) out.push({ from: r.from, to });
  }
  return out;
}

/** 在选区中查找的范围(VSCode findState.searchScope;没开 → null;关闭查找面板即清掉)。⇧⌘L 只在其中选匹配。 */
export function findScopeRanges(state: EditorState): readonly ScopeRange[] | null {
  return state.field(findScopeField, false)?.ranges ?? null;
}

/** 当前是否在选区中查找(测试 / 面板 toggle 同步用)。 */
export function findInSelectionActive(state: EditorState): boolean {
  return !!state.field(findScopeField, false);
}

/**
 * 切换在选区中查找(VSCode toggleFindInSelection):开 → 范围取当前选区(没有非空选区不开);关 → 清掉范围。面板未打开时不处理。
 */
export const toggleFindInSelection: Command = (view) => {
  if (!searchPanelOpen(view.state)) return false;
  if (findInSelectionActive(view.state)) {
    view.dispatch({ effects: setFindScope.of(null) });
    return true;
  }
  const ranges = findScopeFromSelection(view.state);
  if (ranges.length) view.dispatch({ effects: setFindScope.of({ ranges, test: inScopeTest() }) });
  return true;
};

/**
 * 查询形态对不对:一律 literal;非正则须是 LiteralSearchQuery(按 VSCode 语义匹配,见 literal-search),正则须是 RegexpSearchQuery
 *(全字匹配的词边界同非正则;上游 openSearchPanel 的 defaultQuery 新建的是普通 SearchQuery,此前带选区 ⌘F 重开后全字计数变了)。
 */
const wellFormed = (q: SearchQuery): boolean =>
  q.literal && (q.regexp ? q instanceof RegexpSearchQuery : q instanceof LiteralSearchQuery);

/**
 * 查询的 test 与范围保持一致:设置查询 / 切换范围的事务里,查询的 test 不是当前范围的 test → 追加一次带对的 test 的
 * setSearchQuery(默认面板 commit 新建的查询不带 test)。范围开着时关闭面板 → 清掉范围并去掉范围 test(VSCode 关闭查找控件
 * searchScope = null)。
 * 查询一律 literal(VSCode 非正则查找按字面量,TextModelSearch 先 escapeRegExpCharacters):默认面板 commit 新建的查询不带
 * literal(`\n` / `\t` / `\\` 会被当转义)、且是普通 SearchQuery(按 NFKD 匹配),同样追加一次改成 LiteralSearchQuery 的查询
 *(SearchQuery.eq 不比较 literal 与类别:字段相同即相等,计数不重来、待做的跳转不作废)。
 */
const findScopeSync = EditorState.transactionExtender.of((tr) => {
  let scope: FindScope | null = tr.startState.field(findScopeField, false) ?? null;
  let scopeSet = false;
  let query: SearchQuery | null = null;
  for (const e of tr.effects) {
    if (e.is(setFindScope)) {
      scope = e.value;
      scopeSet = true;
    } else if (e.is(setSearchQuery)) query = e.value;
  }
  if (scope && searchPanelOpen(tr.startState) && !searchPanelOpen(tr.state)) {
    const q = getSearchQuery(tr.state);
    return { effects: [setFindScope.of(null), setSearchQuery.of(withQuery(q, { test: undefined, literal: true }))] };
  }
  if (!query && !scopeSet) return null;
  const q = query ?? getSearchQuery(tr.startState);
  const test = scope?.test;
  return q.test === test && wellFormed(q) ? null : { effects: setSearchQuery.of(withQuery(q, { test, literal: true })) };
});

/** 文档变化后把已数到的匹配映射到新位置(VSCode 的查找装饰随编辑移动);被删掉 / 改成空的匹配丢弃。 */
function mapRanges(ranges: readonly number[], changes: ChangeDesc): number[] {
  const out: number[] = [];
  for (let i = 0; i < ranges.length; i += 2) {
    const from = changes.mapPos(ranges[i]!, 1);
    const to = changes.mapPos(ranges[i + 1]!, -1);
    if (to > from || (to === from && ranges[i] === ranges[i + 1])) out.push(from, to);
  }
  return out;
}

/** 第一个起点 >= pos 的匹配下标(匹配数 = 未找到)。 */
function lowerBound(ranges: readonly number[], pos: number): number {
  let lo = 0;
  let hi = ranges.length / 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid * 2]! < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const ANNOUNCE_MARGIN = 30;
const ANNOUNCE_BREAK = /[\s.,:;?!]/;

/** 读屏播报当前匹配(照抄 @codemirror/search src/search.ts 的 announceMatch,MIT,其未导出):「当前匹配. <上下文> 在第 N 行.」 */
function announceMatch(state: EditorState, { from, to }: { from: number; to: number }) {
  const line = state.doc.lineAt(from);
  const lineEnd = state.doc.lineAt(to).to;
  const start = Math.max(line.from, from - ANNOUNCE_MARGIN);
  const end = Math.min(lineEnd, to + ANNOUNCE_MARGIN);
  let text = state.sliceDoc(start, end);
  if (start !== line.from) {
    for (let i = 0; i < ANNOUNCE_MARGIN; i++)
      if (!ANNOUNCE_BREAK.test(text[i + 1] ?? '') && ANNOUNCE_BREAK.test(text[i] ?? '')) {
        text = text.slice(i);
        break;
      }
  }
  if (end !== lineEnd) {
    for (let i = text.length - 1; i > text.length - ANNOUNCE_MARGIN; i--)
      if (!ANNOUNCE_BREAK.test(text[i - 1] ?? '') && ANNOUNCE_BREAK.test(text[i] ?? '')) {
        text = text.slice(0, i);
        break;
      }
  }
  return EditorView.announce.of(
    `${state.phrase('current match')}. ${text} ${state.phrase('on line')} ${line.number}.`,
  );
}

interface Match {
  readonly from: number;
  readonly to: number;
}

const isEmptyAt = (m: Match | null, pos: number): boolean => !!m && m.from === m.to && m.from === pos;

/**
 * 正则查询走 CodeMirror 的跨行游标(判定同 VSCode isMultilineRegexSource,构建期补丁):它从传入的起点截文本,起点之前的字符看不到,
 * \b / 后顾断言在截断处误判;单行游标读整行、从起点设 lastIndex,不受影响。
 */
function usesTruncatingCursor(q: SearchQuery): boolean {
  return q.regexp && isMultilineRegexSource(q.search);
}

/** 正则执行时带上的前文长度(后顾断言 / \b 要看的前文;更长的后顾极少见);匹配离窗口末尾不到这么长时扩大窗口重找。 */
const MATCH_CONTEXT = 1000;
/** 向后找的初始窗口长度(之后每次加倍)。 */
const SEARCH_CHUNK = 10000;

/** 查询的正则(同 CodeMirror RegExpQuery 的 gmu + 大小写);非法 → null。 */
function queryRegExp(q: SearchQuery, sticky: boolean): RegExp | null {
  try {
    return new RegExp(q.search, `gmu${sticky ? 'y' : ''}${q.caseSensitive ? '' : 'i'}`);
  } catch {
    return null;
  }
}

/** 全字匹配:匹配两端都不能处在单词中间(同 @codemirror/search regexpWordTest + searchWordCategorizer;text 里的 [from, to))。 */
function isWholeWordIn(text: string, from: number, to: number): boolean {
  const word = (ch: string) => searchWordCategorizer(ch) === CharCategory.Word;
  const before = (i: number) => [...text.slice(Math.max(0, i - 2), i)].pop() ?? '';
  const after = (i: number) => (i < text.length ? String.fromCodePoint(text.codePointAt(i)!) : '');
  // 空匹配:两侧都不能是单词字符(VSCode isValidMatch 的 left / rightIsWordBounday 对空匹配只看前后字符;此前空匹配一律算)
  if (from === to) return !word(before(from)) && !word(after(from));
  return !((word(before(from)) && word(after(from))) || (word(after(to)) && word(before(to))));
}

/**
 * 匹配 c 在完整上下文里是否成立:sticky 正则从 c.from 起在「前后各带一段原文」(可跨行)的文本上执行,终点相同才算。成立 → 匹配
 *(捕获组;单步替换用)。
 */
function regexpMatchAt(state: EditorState, q: SearchQuery, c: Match): RegExpExecArray | null {
  const start = Math.max(0, c.from - MATCH_CONTEXT);
  const text = state.sliceDoc(start, Math.min(state.doc.length, c.to + MATCH_CONTEXT));
  const re = queryRegExp(q, true);
  if (!re) return null;
  re.lastIndex = c.from - start;
  const m = re.exec(text);
  if (!m || start + m.index + m[0].length !== c.to) return null;
  return q.wholeWord && !isWholeWordIn(text, m.index, m.index + m[0].length) ? null : m;
}

/**
 * 跨行游标会截断起点之前的文本(见 usesTruncatingCursor),改为同 VSCode Searcher:在带前文的窗口上从 pos 设 lastIndex 执行;匹配
 * 贴近窗口末尾(可能被截短)/ 窗口里没有 → 窗口加倍重找。
 */
function regexpSearchFrom(state: EditorState, q: SearchQuery, pos: number): Match | null {
  const re = queryRegExp(q, false);
  if (!re) return null;
  const len = state.doc.length;
  const start = Math.max(0, pos - MATCH_CONTEXT);
  for (let size = SEARCH_CHUNK; ; size *= 2) {
    const end = Math.min(len, pos + size);
    const text = state.sliceDoc(start, end);
    re.lastIndex = pos - start;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const to = m.index + m[0].length;
      if (end < len && to > text.length - MATCH_CONTEXT) break;
      const nextCodePoint = (i: number) => i + ((text.codePointAt(i) ?? 0) > 0xffff ? 2 : 1);
      // u 标志下 lastIndex 落在代理对中间会退回到它的开头:起点在 pos 之前的不算,从 pos 的下一码位再找(游标从 pos 截断)
      if (start + m.index < pos) {
        re.lastIndex = nextCodePoint(pos - start);
        continue;
      }
      // 全字匹配 / 查找范围(q.test,在选区中查找)不成立:从该匹配终点继续(同游标与 VSCode Searcher;逐位重试会找出计数 /
      // 全部替换 / 选中全部都没有的匹配,长行上还是平方级)
      if ((!q.wholeWord || isWholeWordIn(text, m.index, to)) && (!q.test || q.test(m[0], state, start + m.index, start + to))) {
        return { from: start + m.index, to: start + to };
      }
      // 被拒的匹配不算「上一个匹配」:紧接其后的空匹配照样可以是匹配(同打过补丁的游标与计数,见 scripts/vite-codemirror-search.ts)
      re.lastIndex = to > m.index ? to : nextCodePoint(m.index);
    }
    if (end === len) return null;
  }
}

/**
 * 从 pos 起的第一个匹配(搜索,不用已数到的匹配)。跨行游标截断起点之前的文本,\b / 后顾断言在截断处误判(会选中完整文本里不存在
 * 的匹配、替换时写坏单词),那时改走 regexpSearchFrom。
 */
function searchFrom(state: EditorState, q: SearchQuery, pos: number): Match | null {
  if (usesTruncatingCursor(q)) return regexpSearchFrom(state, q, pos);
  const r = q.getCursor(state, pos).next();
  return r.done ? null : r.value;
}

/** 向前找的块大小(同 @codemirror/search 的 FindPrev.ChunkSize)。 */
const PREV_CHUNK = 10000;

// Ported from codemirror/search(RegExpQuery.prevMatchInRange,见文件头)。
/**
 * [from, to] 内最后一个匹配(跳过恰在 skip 处的空匹配)。同 @codemirror/search 正则查询的 prevMatchInRange:从 to 往前按块逐步
 * 扩大范围正向扫;匹配离块起点太近可能是被截断的更长匹配,继续扩大。
 */
function lastMatchIn(state: EditorState, q: SearchQuery, from: number, to: number, skip: number): Match | null {
  for (let size = 1; ; size++) {
    const start = Math.max(from, to - size * PREV_CHUNK);
    let found: Match | null = null;
    const cursor = q.getCursor(state, start, to);
    for (let r = cursor.next(); !r.done; r = cursor.next()) if (!isEmptyAt(r.value, skip)) found = r.value;
    if (found && (start === from || found.from > start + 10)) return found;
    if (start === from) return null;
  }
}

/**
 * 起点 >= pos 的第一个匹配,到尾绕回开头(VSCode model.findNextMatch)。ranges:已数到的完整匹配(二分);null → 搜索。
 */
function matchAtOrAfter(state: EditorState, q: SearchQuery, ranges: readonly number[] | null, pos: number): Match | null {
  if (!ranges) return searchFrom(state, q, pos) ?? (pos > 0 ? searchFrom(state, q, 0) : null);
  const n = ranges.length / 2;
  if (n === 0) return null;
  let i = lowerBound(ranges, pos);
  if (i === n) i = 0;
  return { from: ranges[i * 2]!, to: ranges[i * 2 + 1]! };
}

/**
 * 查找下一个(VSCode _moveToNextMatch):从 after 往后的第一个匹配;它是恰在 after 处的空匹配(正则 ^ / $ / x* / \b)时
 * 从下一位置再找,否则回车永远停在原地。
 */
function nextMatchAfter(state: EditorState, q: SearchQuery, ranges: readonly number[] | null, after: number): Match | null {
  const m = matchAtOrAfter(state, q, ranges, after);
  if (!isEmptyAt(m, after)) return m;
  return matchAtOrAfter(state, q, ranges, after < state.doc.length ? after + 1 : 0);
}

/** 查找上一个(VSCode _moveToPrevMatch):终点 <= before 的最后一个匹配,跳过恰在 before 处的空匹配;没有则绕到末尾。 */
function prevMatchBefore(state: EditorState, q: SearchQuery, ranges: readonly number[] | null, before: number): Match | null {
  if (!ranges) return lastMatchIn(state, q, 0, before, before) ?? lastMatchIn(state, q, before, state.doc.length, before);
  const n = ranges.length / 2;
  if (n === 0) return null;
  let i = lowerBound(ranges, before) - 1;
  while (i >= 0 && ranges[i * 2 + 1]! > before) i--;
  if (i >= 0 && isEmptyAt({ from: ranges[i * 2]!, to: ranges[i * 2 + 1]! }, before)) i--;
  if (i < 0) i = n - 1;
  return { from: ranges[i * 2]!, to: ranges[i * 2 + 1]! };
}

/**
 * VSCode ReplacePattern.buildReplaceString 的 caseOps:逐字符套用,u / l 改一个字符后换下一个操作,U / L 一直用到引用结束;
 * 操作用完后其余原样。
 */
function applyCaseOps(text: string, ops: readonly string[]): string {
  if (!ops.length) return text;
  let out = '';
  let op = 0;
  for (let i = 0; i < text.length; i++) {
    if (op >= ops.length) return out + text.slice(i);
    const kind = ops[op]!;
    out += kind === 'u' || kind === 'U' ? text[i]!.toUpperCase() : text[i]!.toLowerCase();
    if (kind === 'u' || kind === 'l') op++;
  }
  return out;
}

/**
 * 正则替换文本一次扫描(VSCode replacePattern.ts parseReplaceString):`\n` `\t` `\\` 转义,反斜杠后的其它字符两个都原样(`\$1` 是字面
 * `\$1`,不引用捕获组;此前先去转义再展开 `$`,`\$1` 成了反斜杠 + 捕获组);`$$` 是 `$`;`$&` / `$0…` / `$n` 引用匹配 / 捕获组;
 * `$` 后跟其它字符两个都原样(`$\n` 不转义)。`\u` `\l` `\U` `\L` 改写下一个引用的大小写(applyCaseOps),本身不输出。
 * match 为 null:替换文本引用了匹配 → null(VSCode ReplacePattern 非静态:不做保留大小写),否则 → 展开后的静态文本。
 */
function expandRegexReplace(replace: string, match: RegExpExecArray | null): string | null {
  let dynamic = false;
  // \u \l \U \L:攒着,作用于下一个引用(VSCode caseOps);其间的静态文本不受影响
  let caseOps: string[] = [];
  const cased = (text: string): string => {
    const ops = caseOps;
    caseOps = [];
    return applyCaseOps(text, ops);
  };
  // `$` 后最多两位数字(VSCode parseReplaceString 读 `$n` / `$nn`,第三位起是普通字符,同 JS String.replace:`$100` = 第 10 组 + `0`)
  const out = replace.replace(/\\([\s\S])|\$([$&]|\d{1,2})|\$[\s\S]/g, (whole, esc: string | undefined, ref: string | undefined) => {
    if (esc !== undefined) {
      if (esc === 'u' || esc === 'U' || esc === 'l' || esc === 'L') {
        caseOps.push(esc);
        return '';
      }
      return esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === '\\' ? '\\' : whole;
    }
    // `$` 后跟其它字符:两个都原样,后一个也不再当转义(VSCode 扫描越过它:`$\n` 是字面 `$\n`)
    if (ref === undefined) return whole;
    if (ref === '$') return '$';
    dynamic = true;
    if (!match) return whole;
    if (ref === '&') return cased(match[0]);
    if (ref![0] === '0') return cased(match[0]) + ref!.slice(1);
    for (let l = ref!.length; l > 0; l--) {
      const n = +ref!.slice(0, l);
      if (n > 0 && n < match.length) return cased(match[n] ?? '') + ref!.slice(l);
    }
    return cased(whole); // 没有这个捕获组:原样留下,攒着的大小写操作同样在这里用掉(VSCode 套在 _substitute 的返回值上)
  });
  return match || !dynamic ? out : null;
}

/** 从 from 起逐个扫到与 m 同一范围的匹配,取其捕获组;越过 m 仍没有 → undefined。 */
function rerunMatch(state: EditorState, q: SearchQuery, m: Match, from: number): RegExpExecArray | undefined {
  const cursor = q.getCursor(state, from);
  for (let r = cursor.next(); !r.done && r.value.from <= m.from; r = cursor.next()) {
    if (r.value.from === m.from && r.value.to === m.to) return (r.value as { match?: RegExpExecArray }).match;
  }
  return undefined;
}

/**
 * 替换文本(照抄 @codemirror/search src/search.ts 的 unquote + 正则 getReplacement,MIT,其未导出):正则模式 \n \t \\ 转义、
 * $& / $0 / $$ / $n 捕获组;非正则原样(VSCode findModel._getReplacePattern:非正则为 ReplacePattern.fromStaticValue,只有正则才
 * parseReplaceString)。按 VSCode parseReplaceString(replacePattern.ts,见文件头):$0 同 $&(其后的数字是普通字符,$01 = 整个
 * 匹配 + 1);\r 不是转义,原样保留(CodeMirror 的 unquote 会转成回车)。
 * preserveCase:替换文本是静态的(不引用捕获组)时按被替换文本的大小写形态改写(VSCode ReplacePattern.buildReplaceString)。
 * regexMatch:调用方已有的正则匹配结果(全部替换逐个扫到的),省得重跑。
 */
function replacementFor(state: EditorState, q: SearchQuery, m: Match, preserveCase = false, regexMatch?: RegExpExecArray): string {
  if (!q.regexp) return preserveCase ? buildReplaceStringWithCasePreserved([state.sliceDoc(m.from, m.to)], q.replace) : q.replace;
  const staticText = expandRegexReplace(q.replace, null);
  if (preserveCase && staticText !== null) return buildReplaceStringWithCasePreserved([state.sliceDoc(m.from, m.to)], staticText);
  // 已数到的匹配不带捕获组:重跑正则取这个匹配。不能从匹配起点重跑:含 [^ / \s 等的正则走跨行游标,它从起点截文本,后顾断言
  // 看不到前面的字符、匹配不上(此前把未展开的 $1 写进文档)。先在匹配起点取:单行游标读整行,从起点重跑即同一匹配;跨行游标在
  // 完整上下文里核对(regexpMatchAt;计数封顶时匹配可以从一串中间开始,从前面扫切分不同)。再从所在行行首扫到它,仍取不到
  //(超长后顾)最后从文档开头扫。都取不到 → 不替换(VSCode findModel.replace 在整篇文档上取捕获组)。
  const match =
    regexMatch ??
    (usesTruncatingCursor(q) ? regexpMatchAt(state, q, m) ?? undefined : rerunMatch(state, q, m, m.from)) ??
    rerunMatch(state, q, m, state.doc.lineAt(m.from).from) ??
    rerunMatch(state, q, m, 0);
  if (!match) return state.sliceDoc(m.from, m.to);
  return expandRegexReplace(q.replace, match)!;
}

/**
 * 匹配在视口外时滚到视口中央,在视口内不滚(VSCode findModel._setCurrentFindMatch 的 revealRangeInCenterIfOutsideViewport:按匹配
 * 范围本身判断 —— 自动换行的长段落里已可见的匹配不滚)。按匹配首尾字符的屏幕坐标判断;未渲染(coordsAtPos 为 null)即视口外。
 * at:量坐标用的范围(默认 range;替换时视图仍是替换前的文档,传映射回旧文档的位置)。
 */
export function revealMatch(view: EditorView, range: SelectionRange, at: { from: number; to: number } = range): StateEffect<unknown> {
  const scroller = view.scrollDOM.getBoundingClientRect();
  const start = view.coordsAtPos(at.from, 1);
  const end = at.to === at.from ? start : view.coordsAtPos(at.to, -1);
  const inside = !!start && !!end && start.top >= scroller.top && end.bottom <= scroller.bottom;
  return EditorView.scrollIntoView(range, { y: inside ? 'nearest' : 'center' });
}

/**
 * 选中匹配并播报 / 滚动(同 @codemirror/search 的 findNext;焦点在查找框时全选,同其 selectSearchInput —— 边输入边跳转时
 * selectInput 为 false,不全选正在输入的查找框)。
 */
function selectMatch(view: EditorView, { from, to }: Match, selectInput = true): void {
  const selection = EditorSelection.single(from, to);
  view.dispatch({
    selection,
    effects: [announceMatch(view.state, { from, to }), revealMatch(view, selection.main)],
    userEvent: 'select.search',
  });
  const input = view.dom.querySelector<HTMLInputElement>('.cm-search [main-field]');
  if (selectInput && input && input === view.root.activeElement) input.select();
}

/**
 * 查找下一个 / 上一个。ranges:已数到的完整匹配(null → 搜索)。文本查询不会有空匹配,未数完时沿用 @codemirror/search 自己的
 * findNext / findPrevious;正则未数完时自己搜(它的 findNext 遇空匹配停在原地)。查询无效(空 / 非法正则)→ 不动(VSCode 无匹配时
 * 什么也不做;CodeMirror 的 findNext 会把焦点移进查找框)。
 */
function stepMatch(view: EditorView, dir: 1 | -1, ranges: readonly number[] | null): boolean {
  const { state } = view;
  const q = getSearchQuery(state);
  if (!q.valid) return false;
  if (!ranges && !q.regexp) return (dir === 1 ? findNext : findPrevious)(view);
  const sel = state.selection.main;
  const m = dir === 1 ? nextMatchAfter(state, q, ranges, sel.to) : prevMatchBefore(state, q, ranges, sel.from);
  if (!m) return false;
  selectMatch(view, m);
  return true;
}

/** 已数到的匹配里终点 <= pos 的最后一个的终点(没有 → 0):整篇匹配按顺序首尾相接地切,从这里往后扫与整篇切分一致。 */
function prevMatchEnd(ranges: readonly number[], pos: number): number {
  let i = lowerBound(ranges, pos) - 1;
  while (i >= 0 && ranges[i * 2 + 1]! > pos) i--;
  return i < 0 ? 0 : ranges[i * 2 + 1]!;
}

/**
 * 从 scan 起逐个往后找,第一个起点 >= after 的匹配(跳过恰在 after 处的空匹配),到尾绕回开头。scan 是整篇匹配切分的边界时,
 * 结果是整篇重算后的匹配之一(VSCode replace() 后 research(true) 重算匹配,再取起点 >= 起点位置的第一个);直接从 after 搜会切出
 * 错位的范围(`aaaaa` 查 `aa` 替换为 `a`:第二次替换后选中 [1,3],不是匹配,再按替换只跳不换)。
 */
function nextMatchFrom(state: EditorState, q: SearchQuery, scan: number, after: number): Match | null {
  // 紧接在上一个非空匹配终点的空匹配不算(同计数:CodeMirror 游标跳过它;`aa` 查 `b|a*` 只有 [0,2],不是 [0,2] 加 [2,2])
  let lastEnd = -1;
  for (let p = scan; p <= state.doc.length; ) {
    const m = searchFrom(state, q, p);
    if (!m) break;
    const adjacentEmpty = m.from === m.to && m.from === lastEnd;
    if (!adjacentEmpty && m.from >= after && !isEmptyAt(m, after)) return m;
    if (m.to > m.from) lastEnd = m.to;
    p = m.to > m.from ? m.to : m.to + 1;
  }
  return after > 0 || scan > 0 ? searchFrom(state, q, 0) : null;
}

/**
 * 替换(VSCode findModel.replace()):选区恰是起点 >= 选区起点的第一个匹配 → 替换它,并选中替换结尾之后的下一个匹配(替换结果
 * 仍匹配时不会停在原处);否则只选中那个匹配。一次替换一个事务(撤销一步撤回一次)。@codemirror/search 的 replaceNext 替换后
 * 选区停在替换出的文字上,每处要按两次,替换结果仍匹配时永远卡住。
 */
function replaceStep(
  view: EditorView,
  ranges: readonly number[] | null,
  preserveCase: boolean,
  setStart: (pos: number) => void,
): boolean {
  const { state } = view;
  const q = getSearchQuery(state);
  // 查询无效(空 / 非法正则)→ 不动(VSCode 无匹配时什么也不做;CodeMirror 的 replaceNext 会把焦点移进查找框)
  if (!q.valid) return false;
  if (state.readOnly) return false;
  const sel = state.selection.main;
  const m = matchAtOrAfter(state, q, ranges, sel.from);
  if (!m) return false;
  if (m.from !== sel.from || m.to !== sel.to) {
    selectMatch(view, m);
    return true;
  }
  const changes = state.changes({ from: m.from, to: m.to, insert: state.toText(replacementFor(state, q, m, preserveCase)) });
  const after = state.update({ changes }).state;
  const end = changes.mapPos(m.to, 1);
  // 下一个匹配在替换后的文档里重找(VSCode research(true) 先重算匹配):映射过来的旧匹配里还留着被替换的那处(只剩它时绕回去
  // 选中替换出的文字)、没有替换后才出现的匹配(^a 替换为空)、也可能已不再匹配(后顾断言)
  const next = nextMatchFrom(after, q, ranges ? prevMatchEnd(ranges, m.from) : end, end);
  const selection = next ? EditorSelection.single(next.from, next.to) : EditorSelection.single(end);
  view.dispatch({
    changes,
    selection,
    effects: [
      EditorView.announce.of(`${state.phrase('replaced match on line $', state.doc.lineAt(m.from).number)}.`),
      // 下一个匹配同查找跳转:视口外居中(VSCode research(true) → _setCurrentFindMatch)
      // (视图还是替换前的文档:按映射回旧文档的位置量坐标)
      ...(next
        ? [
            announceMatch(after, next),
            revealMatch(view, selection.main, {
              from: changes.invertedDesc.mapPos(next.from, 1),
              to: changes.invertedDesc.mapPos(next.to, -1),
            }),
          ]
        : []),
    ],
    userEvent: 'input.replace',
  });
  // 起点 = 被替换处起点 + 替换文本长度(VSCode replace() 的 setStartPosition)
  setStart(end);
  return true;
}

/**
 * 全部替换(VSCode findModel.replaceAll):逐个匹配算替换文本(保留大小写时按其大小写改写),一个事务(撤销一步)。范围限定经查询的
 * test 自动生效。不用 CodeMirror 的 replaceAll:查询是 literal,它的 getReplacement 在正则模式下也不解析 \n / \t。
 */
/** 超过这么多处的全部替换合成一条改动。 */
const BULK_CHANGE_MIN = 1000;
/** 同一行里至少这么多处才合并;总处数达到 BULK_MERGE_ALL_MIN 时不看这个下限。 */
const BULK_LINE_MIN = 64;
const BULK_MERGE_ALL_MIN = 100_000;

/**
 * CodeMirror 对一次事务里的每条改动各做一次 Text.replace(所在行越长越慢):10 万行并成一行 ≈ 16 秒、20 万字符的单行里
 * 10 万处 ≈ 13 秒,界面冻结。处数很多时把同一行里相邻的改动连同其间的原文合成一条(同样的结果,毫秒级)。合成段内部的位置只能按
 * 整段映射,所以在「要保位置的点」(各选区端点、「在选区中查找」各段的端点、折叠块端点)处断开:否则多段查找范围会被撑成一段(下一次
 * 全部替换改到范围外)、光标跳到首个匹配。changes 须按位置升序、互不重叠(查找游标的顺序)。
 */
function bulkChanges(
  state: EditorState,
  changes: readonly { from: number; to: number; insert: string }[],
): readonly { from: number; to: number; insert: string }[] {
  if (changes.length < BULK_CHANGE_MIN) return changes;
  const anchors: number[] = [];
  for (const r of state.selection.ranges) anchors.push(r.from, r.to);
  for (const r of state.field(findScopeField, false)?.ranges ?? []) anchors.push(r.from, r.to);
  // 折叠块的端点(收尾行缩进之后):落进合成段会退到段首,缩进露在占位符外
  foldedRanges(state).between(0, state.doc.length, (from, to) => void anchors.push(from, to));
  anchors.sort((a, b) => a - b);
  const out: { from: number; to: number; insert: string }[] = [];
  // 一行(其间没有换行的一串改动)里处数不多的不合并、照旧逐条提交:慢的是「一行里很多处」(长行 / 多行并成一行),而同一文档
  // 的其它视图(分屏、后台组的缓存状态)原样套用这批改动,它们的光标 / 折叠端点不在上面的断点里 —— 普通行上的几处合并了,那边
  // 的折叠终点、光标就漂。下限按整行的处数算、不按被断点切开的小段算:1000 个选区把长行切成每段几十处时仍要合并(否则退回
  // 逐条,10 万处 ≈ 6 秒)。总处数极多时(逐条提交本身近 1 秒)连普通行也合并
  const lineMin = changes.length >= BULK_MERGE_ALL_MIN ? 2 : BULK_LINE_MIN;
  let k = 0;
  let lineStart = 0; // 本行第一处的下标
  let cuts: number[] = []; // 本行里被断点断开的位置(下标:该处起另起一段)
  const flushLine = (end: number): void => {
    if (end - lineStart < lineMin) {
      for (let j = lineStart; j < end; j += 1) out.push(changes[j]!);
    } else {
      cuts.push(end);
      let from = lineStart;
      for (const cut of cuts) {
        if (cut - from === 1) out.push(changes[from]!);
        else if (cut > from) {
          const parts: string[] = [];
          for (let j = from; j < cut; j += 1) {
            if (j > from) parts.push(state.sliceDoc(changes[j - 1]!.to, changes[j]!.from));
            parts.push(changes[j]!.insert);
          }
          out.push({ from: changes[from]!.from, to: changes[cut - 1]!.to, insert: parts.join('') });
        }
        from = cut;
      }
    }
    lineStart = end;
    cuts = [];
  };
  for (let i = 1; i < changes.length; i += 1) {
    const prev = changes[i - 1]!;
    const c = changes[i]!;
    // 两处之间隔着换行 → 不合并:跨行合并会让段内按行记的标记漂移(断点换行、折叠块被展开)
    if (state.sliceDoc(prev.to, c.from).includes('\n')) {
      flushLine(i);
      continue;
    }
    // 上一处起点到这一处终点之间有要保位置的点 → 两处不合并
    while (k < anchors.length && anchors[k]! < prev.from) k += 1;
    if (k < anchors.length && anchors[k]! <= c.to) cuts.push(i);
  }
  flushLine(changes.length);
  return out;
}

function replaceAllStep(view: EditorView, preserveCase: boolean): boolean {
  const { state } = view;
  const q = getSearchQuery(state);
  if (!q.valid) return false; // 同 replaceStep:查询无效不动
  if (state.readOnly) return false;
  const changes: { from: number; to: number; insert: string }[] = [];
  const cursor = q.getCursor(state);
  for (let r = cursor.next(); !r.done; r = cursor.next()) {
    const m = r.value as Match & { match?: RegExpExecArray };
    changes.push({ from: m.from, to: m.to, insert: replacementFor(state, q, m, preserveCase, m.match) });
  }
  if (!changes.length) return false;
  view.dispatch({
    changes: bulkChanges(state, changes),
    effects: EditorView.announce.of(`${state.phrase('replaced $ matches', changes.length)}.`),
    userEvent: 'input.replace.all',
  });
  return true;
}

/**
 * 选中所有匹配为多个选区(VSCode findModel.selectAllMatches / 查找控件里 ⇧⌘L 的 multicursor selectAll:查找控件拥有查找条件时
 * 按查找词 / 选项 / 范围选)。主选区:primary 'equal' → 与原选区相同的那个匹配(⌥Enter),'intersect' → 与原选区相交的那个(⇧⌘L);
 * 都没有时第一个。ranges:已数到的完整匹配(null → 搜索)。超过 SELECT_ALL_MAX 个不选、选区不动(键仍算已处理),同编辑区 ⇧⌘L
 *(codemirror-occurrence-commands)与 CodeMirror selectMatches 的上限;VSCode 不封顶,但 CodeMirror 多光标输入走
 * changeByRange(逐选区映射前面所有改动,O(n²)),几千个光标输入一个字符就冻结数秒。
 */
function selectAllFound(view: EditorView, ranges: readonly number[] | null, primary: 'equal' | 'intersect'): boolean {
  const { state } = view;
  const q = getSearchQuery(state);
  if (!q.valid || !q.search) return false;
  const found: SelectionRange[] = [];
  // 已数到的完整匹配至多 FIND_MATCH_LIMIT(1000)个(超过即封顶,completeRanges 给 null),不会超上限
  if (ranges) for (let i = 0; i < ranges.length; i += 2) found.push(EditorSelection.range(ranges[i]!, ranges[i + 1]!));
  else {
    const cursor = q.getCursor(state);
    for (let r = cursor.next(); !r.done; r = cursor.next()) {
      if (found.length >= SELECT_ALL_MAX) return true;
      found.push(EditorSelection.range(r.value.from, r.value.to));
    }
  }
  if (!found.length) return false;
  const sel = state.selection.main;
  const at = found.findIndex((r) =>
    primary === 'equal' ? r.from === sel.from && r.to === sel.to : r.from <= sel.to && r.to >= sel.from,
  );
  view.dispatch({
    selection: EditorSelection.create(found, Math.max(0, at)),
    scrollIntoView: true,
    userEvent: 'select.search.matches',
  });
  return true;
}

/** 主选区恰好是第几个匹配(1 起;不在已数到的匹配上为 0)。二分。 */
function currentIndex(ranges: readonly number[], from: number, to: number): number {
  let lo = 0;
  let hi = ranges.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const f = ranges[mid * 2]!;
    if (f < from) lo = mid + 1;
    else if (f > from) hi = mid - 1;
    else return ranges[mid * 2 + 1] === to ? mid + 1 : 0;
  }
  return 0;
}

/** 选项复选框(默认面板 input name)→ 共享选项与面板 phrase。 */
const OPTION_FIELDS: ReadonlyArray<readonly [name: string, option: FindOption, phrase: string]> = [
  ['case', 'caseSensitive', 'match case'],
  ['word', 'wholeWord', 'by word'],
  ['re', 'regex', 'regexp'],
];
const OPTION_INPUT_NAME: Readonly<Record<FindOption, string>> = { caseSensitive: 'case', wholeWord: 'word', regex: 're' };
/** 按钮(默认面板 button name)→ 面板 phrase 与面板内按键(VSCode 查找控件 tooltip「下一个匹配项 (Enter)」)。 */
const BUTTON_TITLES: ReadonlyArray<readonly [name: string, phrase: string, combo?: string]> = [
  ['next', 'next', 'enter'],
  ['prev', 'previous', 'shift+enter'],
  ['select', 'all', 'alt+enter'],
  ['replace', 'replace'],
  ['replaceAll', 'replace all', 'mod+alt+enter'],
  ['close', 'close', 'escape'],
];

/** toggle 字形(VSCode codicon selection / preserve-case 的文字版)。 */
const IN_SELECTION_GLYPH = '≡';
const PRESERVE_CASE_GLYPH = 'AB';

/** 在选区中查找 / 保留大小写的切换键(VSCode ToggleSearchScopeKeybinding / TogglePreserveCaseKeybinding:mac ⌥⌘L / ⌥⌘P,其它 Alt+L / P)。 */
const findToggleCombo = (letter: 'l' | 'p'): string => `${detectPlatform() === 'mac' ? 'mod+alt' : 'alt'}+${letter}`;

/**
 * 面板上追加的 toggle(在选区中查找 / 保留大小写):与 Aa / ab / .* 同一外观(label.cm-search-option + 透明原生复选框 + aria-hidden
 * 字形 + 视觉隐藏的名称),tooltip「名称 (快捷键)」。
 */
function createToggle(doc: Document, name: string, glyph: string, label: string, combo: string): HTMLLabelElement {
  const el = doc.createElement('label');
  el.className = 'cm-search-option';
  el.setAttribute('title', withHotkey(label, hotkeyText(combo)));
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.name = name;
  const glyphEl = doc.createElement('span');
  glyphEl.setAttribute('aria-hidden', 'true');
  glyphEl.textContent = glyph;
  const nameEl = doc.createElement('span');
  nameEl.className = 'cm-search-option-name';
  nameEl.textContent = label;
  el.append(input, glyphEl, nameEl);
  return el;
}

/** 默认面板控件补 tooltip(VSCode:选项 / 按钮悬停显示名称与快捷键)。默认面板的复选框 / 按钮本身无 title。 */
function addPanelTitles(view: EditorView, panel: HTMLElement): void {
  for (const [name, option, phrase] of OPTION_FIELDS) {
    const label = panel.querySelector(`input[name="${name}"]`)?.closest('label');
    label?.setAttribute('title', findOptionTooltip(view.state.phrase(phrase), option));
  }
  for (const [name, phrase, combo] of BUTTON_TITLES) {
    const label = view.state.phrase(phrase);
    panel.querySelector(`button[name="${name}"]`)?.setAttribute('title', withHotkey(label, combo && hotkeyText(combo)));
  }
}

/**
 * 选项复选框 → toggle(VSCode findInput 与终端 / 在文件中查找的 Aa / ab / .*):按共享顺序(默认面板是 case / regexp / by word)
 * 移进紧跟 after 的 role=group「搜索选项」;label 内补 aria-hidden 字形,原文字包成视觉隐藏(可访问名仍是选项名)。
 * 仍是原生复选框:勾选态由默认面板随 setSearchQuery 同步,点击 / 空格照常翻转查找状态,无需另写同步。外观见 code-editor-theme。
 */
function arrangeOptionToggles(panel: HTMLElement, after: Element): void {
  const doc = panel.ownerDocument;
  const group = doc.createElement('span');
  group.className = 'cm-search-options';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', t(FIND_OPTIONS_GROUP_KEY));
  for (const option of FIND_OPTIONS) {
    const input = panel.querySelector(`input[name="${OPTION_INPUT_NAME[option]}"]`);
    const label = input?.closest('label');
    if (!input || !label) continue;
    label.classList.add('cm-search-option');
    for (const node of [...label.childNodes]) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const name = doc.createElement('span');
      name.className = 'cm-search-option-name';
      node.replaceWith(name);
      name.append(node);
    }
    const glyph = doc.createElement('span');
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = FIND_OPTION_GLYPHS[option];
    input.after(glyph);
    group.append(label);
  }
  after.after(group);
}

/** 按键路径上同步扫描的时间上限(ms);扫不完的放到后续分片(每片同样上限),期间计数显示「N+」/「…」。 */
const SCAN_SLICE_MS = 8;
/** 大文档编辑后重数的延迟(VSCode findModel `_updateDecorationsScheduler` 同为 100ms);期间沿用随编辑映射的旧匹配。 */
const DOC_CHANGE_RESCAN_DELAY_MS = 100;

class FindWidget {
  private panel: HTMLElement | null = null;
  private input: HTMLInputElement | null = null;
  private replaceInput: HTMLInputElement | null = null;
  private count: HTMLElement | null = null;
  /** 查找框 / 替换框正在输入法组字(compositionstart → compositionend):组字中不提交查询、不跳转。 */
  private composing = false;
  /**
   * 边输入边跳转的起点(VSCode FindDecorations 的 startPosition):面板打开 / 再次「查找」时取光标;此后只随用户移动光标
   *(选择类 userEvent,查找自己的跳转除外)与文档修改更新 —— 回车跳到别处后继续输入,仍从起点找第一个匹配。
   */
  private startPos = 0;
  /** 边输入边跳转待做:查询变了但计数分片还没扫完(大文档)→ 扫完再跳,不在按键里整篇搜索;查询再变 / 用户移动光标即作废。 */
  private moveOnType: SearchQuery | null = null;
  /** 「在选区中查找」toggle 的复选框(勾选态随 findScopeField 同步)。 */
  private inSelection: HTMLInputElement | null = null;
  private preserveCaseInput: HTMLInputElement | null = null;
  /** 保留大小写(VSCode preserveCase;本编辑器内跨面板开关保留)。 */
  private preserveCase = false;
  private query: SearchQuery | null = null;
  private ranges: number[] = [];
  private capped = false;
  /** ranges 是当前查询在当前文档上的完整结果(查找下一个 / 上一个可直接用,VSCode 同:匹配数在上限内时用装饰跳转)。 */
  private complete = false;
  /** 计数还在进行(查询刚变,ranges 是已扫到的部分):计数显示「N+」/「…」,不标红。 */
  private pending = false;
  /** 上次全文扫描一个分片没扫完:之后的文档变化走防抖重数,不在按键里同步试扫。 */
  private large = false;
  private scan: MatchScan | null = null;
  private sliceTimer: ReturnType<typeof setTimeout> | undefined;
  private rescanTimer: ReturnType<typeof setTimeout> | undefined;
  /** 查找历史:条目全窗口共享,↑ / ↓ 导航位置本查找框独立(VSCode 每个 HistoryInputBox 自己的 HistoryNavigator)。 */
  private readonly history = editorFindHistory.forInput();
  private unregisterInput: (() => void) | null = null;

  constructor(private readonly view: EditorView) {
    this.sync(true);
  }

  update(update: ViewUpdate): void {
    if (update.docChanged && this.ranges.length) this.ranges = mapRanges(this.ranges, update.changes);
    for (const tr of update.transactions) {
      const userSelect = !!tr.selection && tr.isUserEvent('select');
      // 待做的输入时跳转让位给之后的任何用户导航 / 选择 / 编辑(含查找自己的回车 / ⌘G / ⌥Enter / 替换):扫完不再把选区拉回
      if (tr.docChanged || userSelect) this.moveOnType = null;
      if (tr.docChanged && tr.isUserEvent('input.replace')) {
        // VSCode 替换 / 全部替换期间 _ignoreModelContentChanged:起点不随光标,保持原行列(单个替换另设,见 replace())
        const line = tr.startState.doc.lineAt(Math.min(this.startPos, tr.startState.doc.length));
        const next = tr.newDoc.line(Math.min(line.number, tr.newDoc.lines));
        this.startPos = next.from + Math.min(this.startPos - line.from, next.length);
      } else if (tr.docChanged || (userSelect && !tr.isUserEvent('select.search'))) {
        // VSCode findModel:光标因用户操作移动(CursorChangeReason.Explicit)或文档修改时把起点设为光标
        this.startPos = tr.state.selection.main.head;
      }
    }
    this.sync(update.docChanged);
  }

  /** 面板是否打开(已挂到面板上)。 */
  get open(): boolean {
    return this.panel !== null;
  }

  /** 重新开始一次查找(VSCode 每次 start 重建 findModel):起点取当前光标。 */
  resetStart(): void {
    this.startPos = this.view.state.selection.main.head;
  }

  /**
   * 把查找框 / 替换框的当前值提交为查询(VSCode findInput 在 input 事件即更新查找状态;默认面板只在 keyup / change 时提交,菜单粘贴、
   * 拖入、输入法鼠标选词等不触发按键的输入会漏掉)。moveCursor:查找词变了时选中起点之后的第一个匹配(VSCode findOnType +
   * cursorMoveOnType,research(moveCursor) → _moveToNextMatch(startPosition));空查找词 / 无匹配不动。
   */
  private commit(moveCursor: boolean): void {
    if (!this.input) return;
    const q = getSearchQuery(this.view.state);
    const next = withQuery(q, { search: this.input.value, replace: this.replaceInput?.value ?? q.replace });
    if (next.eq(q)) return;
    this.view.dispatch({ effects: setSearchQuery.of(next) });
    if (!moveCursor || next.search === q.search) return;
    this.moveOnType = getSearchQuery(this.view.state);
    this.flushMoveOnType();
  }

  /** 计数已扫完(未扫完则等 scheduleSlice 扫完再调)且查询未变 → 选中起点之后的第一个匹配(封顶时从起点搜索)。 */
  private flushMoveOnType(): void {
    const target = this.moveOnType;
    if (!target || this.pending) return;
    this.moveOnType = null;
    const { state } = this.view;
    const q = getSearchQuery(state);
    if (!q.valid || !q.eq(target)) return;
    const m = nextMatchAfter(state, q, this.completeRanges(), Math.min(this.startPos, state.doc.length));
    if (m) selectMatch(this.view, m, false);
  }

  destroy(): void {
    this.detach();
  }

  private sync(docChanged: boolean): void {
    const { state } = this.view;
    const panel = searchPanelOpen(state) ? this.view.dom.querySelector<HTMLElement>('.cm-panel.cm-search') : null;
    if (panel !== this.panel) {
      this.detach();
      if (panel) this.attach(panel);
    }
    if (!this.panel) return;
    const q = getSearchQuery(state);
    if (!this.query || !q.eq(this.query)) {
      this.query = q;
      this.recount(true);
    } else if (docChanged) {
      this.complete = false;
      this.cancelScan();
      // 小文档照旧当场重数;大文档(上次一个分片扫不完)防抖,期间显示映射后的旧匹配
      if (this.large) {
        this.rescanTimer = setTimeout(() => {
          this.rescanTimer = undefined;
          this.recount(false);
          this.render();
        }, DOC_CHANGE_RESCAN_DELAY_MS);
      }
      else this.recount(false);
    }
    this.render();
  }

  private cancelScan(): void {
    clearTimeout(this.sliceTimer);
    clearTimeout(this.rescanTimer);
    this.sliceTimer = this.rescanTimer = undefined;
    this.scan = null;
  }

  /**
   * 从头数当前查询:先在当前调用里扫一个分片(小文档就此扫完,行为与同步计数相同),扫不完的分片排到后续宏任务。
   * showPartial:查询变了 → 期间显示已扫到的部分(「N+」/「…」);文档变了 → 期间保留映射后的旧匹配,扫完再换。
   */
  private recount(showPartial: boolean): void {
    this.cancelScan();
    const scan = new MatchScan(this.view.state, this.query!);
    if (scan.run(performance.now() + SCAN_SLICE_MS)) {
      this.large = false;
      this.finish(scan);
      return;
    }
    this.large = true;
    this.scan = scan;
    this.complete = false;
    if (showPartial) {
      this.ranges = scan.ranges;
      this.capped = false;
      this.pending = true;
    }
    this.scheduleSlice();
  }

  private scheduleSlice(): void {
    this.sliceTimer = setTimeout(() => {
      this.sliceTimer = undefined;
      const scan = this.scan;
      if (!scan) return;
      if (!scan.run(performance.now() + SCAN_SLICE_MS)) {
        this.scheduleSlice();
        return;
      }
      this.finish(scan);
      this.render();
      this.flushMoveOnType();
    }, 0);
  }

  private finish(scan: MatchScan): void {
    this.scan = null;
    this.ranges = scan.ranges;
    this.capped = scan.capped;
    this.complete = true;
    this.pending = false;
  }

  /**
   * 查找下一个 / 上一个(dir 1 / -1)用已数到的完整匹配跳转(VSCode findModel:匹配数在上限内时 moveToNextMatch 用装饰,不重新搜索);
   * 语义同 @codemirror/search 的 findNext / findPrevious(从选区往后 / 往前,到头绕回),空匹配不停在原地(见 stepMatch)。计数未完成 /
   * 封顶时搜索。面板未开 → undefined。
   */
  navigate(dir: 1 | -1): boolean | undefined {
    if (!this.panel) return undefined;
    this.commit(false);
    return stepMatch(this.view, dir, this.completeRanges());
  }

  /** 替换(面板「替换」按钮、替换框回车);面板未打开 → undefined。先提交框里的当前值(替换不写旧文本)。 */
  replace(): boolean | undefined {
    if (!this.panel) return undefined;
    this.commit(false);
    return replaceStep(this.view, this.completeRanges(), this.preserveCase, (pos) => (this.startPos = pos));
  }

  /** 全部替换(面板「全部替换」按钮、⌘⌥Enter);面板未打开 → undefined。先提交框里的当前值。 */
  replaceAll(): boolean | undefined {
    if (!this.panel) return undefined;
    this.commit(false);
    return replaceAllStep(this.view, this.preserveCase);
  }

  /**
   * 选中所有匹配(⌥Enter / 面板「全部」按钮:VSCode selectAllMatches,之后焦点回到编辑区;查找框 ⇧⌘L:VSCode 查找控件拥有查找条件时的
   * selectHighlights,焦点留在面板)。面板未打开 → undefined。
   */
  selectAll(focusEditor: boolean): boolean | undefined {
    if (!this.panel) return undefined;
    this.commit(false);
    const done = selectAllFound(this.view, this.completeRanges(), focusEditor ? 'equal' : 'intersect');
    if (done && focusEditor) this.view.focus();
    return done;
  }

  /** 切换保留大小写(VSCode togglePreserveCase ⌥⌘P);面板未打开 → undefined。 */
  togglePreserveCase(): boolean | undefined {
    if (!this.panel) return undefined;
    this.preserveCase = !this.preserveCase;
    this.render();
    rememberGroupFind(this.view);
    return true;
  }

  /** 编辑器组内换 tab 时套用共享的保留大小写(见 restoreGroupFind)。 */
  setPreserveCase(on: boolean): void {
    this.preserveCase = on;
    this.render();
  }

  /** 测试用:当前是否保留大小写。 */
  get preservingCase(): boolean {
    return this.preserveCase;
  }

  /** 已数到的匹配是当前查询在当前文档上的完整结果(未封顶)→ 它;否则 null(调用方搜索)。 */
  private completeRanges(): readonly number[] | null {
    if (!this.complete || this.capped || !this.query) return null;
    const q = getSearchQuery(this.view.state);
    return q.valid && q.eq(this.query) ? this.ranges : null;
  }

  private render(): void {
    if (!this.panel) return;
    const { state } = this.view;
    const q = getSearchQuery(state);
    const sel = state.selection.main;
    // 非法正则:错误信息(同 @codemirror/search 编译用的 flags `gmu`)放进查找框与计数区的 title —— 悬停可见,
    // 也是查找框的可访问描述(VSCode 查找框弹出正则错误信息)
    const error = q.regexp && q.search && !q.valid ? regexSyntaxError(q.search, 'gmu') : null;
    const count: FindCountState = {
      empty: q.search === '',
      total: this.ranges.length / 2,
      current: currentIndex(this.ranges, sel.from, sel.to),
      capped: this.capped,
      invalid: error !== null,
      pending: this.pending,
    };
    const text = formatFindCount(count);
    // 文案不变不写 DOM:role=status 只在变化时播报
    if (this.count && this.count.textContent !== text) this.count.textContent = text;
    const noResults = !count.empty && !count.pending && count.total === 0;
    this.count?.toggleAttribute('data-no-results', noResults);
    if (noResults) this.input?.setAttribute('aria-invalid', 'true');
    else this.input?.removeAttribute('aria-invalid');
    for (const el of [this.input, this.count]) {
      if (error) el?.setAttribute('title', error);
      else el?.removeAttribute('title');
    }
    if (this.inSelection) this.inSelection.checked = findInSelectionActive(state);
    if (this.preserveCaseInput) this.preserveCaseInput.checked = this.preserveCase;
  }

  private attach(panel: HTMLElement): void {
    this.panel = panel;
    this.query = null;
    addPanelTitles(this.view, panel);
    this.input = panel.querySelector<HTMLInputElement>('[main-field]');
    const count = panel.ownerDocument.createElement('span');
    count.className = 'cm-search-count';
    // 计数 / 「无结果」经 live region 播报(同终端查找 TerminalSearchBar);焦点在查找框时读屏也能听到
    count.setAttribute('role', 'status');
    this.count = count;
    this.input?.after(count);
    arrangeOptionToggles(panel, count);
    // 在选区中查找(VSCode 查找控件里紧跟上一个 / 下一个按钮):放在「全部」按钮之后
    const doc = panel.ownerDocument;
    const inSelection = createToggle(doc, 'inSelection', IN_SELECTION_GLYPH, t('editor.find.in_selection'), findToggleCombo('l'));
    (panel.querySelector('button[name="select"]') ?? count).after(inSelection);
    this.inSelection = inSelection.querySelector('input');
    // 保留大小写(VSCode 替换框里的 AB):紧跟替换框;只读文档无替换框
    const replace = panel.querySelector<HTMLInputElement>('input[name="replace"]');
    this.replaceInput = replace;
    if (replace) {
      const preserve = createToggle(doc, 'preserveCase', PRESERVE_CASE_GLYPH, t('editor.find.preserve_case'), findToggleCombo('p'));
      replace.after(preserve);
      this.preserveCaseInput = preserve.querySelector('input');
    }
    panel.addEventListener('change', this.onToggleChange);
    panel.addEventListener('keydown', this.onPanelKeyDownCapture, true);
    panel.addEventListener('keyup', this.onPanelKeyUpCapture, true);
    panel.addEventListener('click', this.onPanelClickCapture, true);
    panel.addEventListener('input', this.onInput);
    panel.addEventListener('compositionstart', this.onCompositionStart);
    panel.addEventListener('compositionend', this.onCompositionEnd);
    this.input?.addEventListener('keydown', this.onKeyDown);
    // 焦点在查找框时 ⇧⌘F 带入查找词与选项(VSCode SearchView.updateTextFromFindWidget,见 panels/Search/editor-selection-seed)
    this.unregisterInput = this.input
      ? registerFindWidgetInput(this.input, () => {
          const q = getSearchQuery(this.view.state);
          return { search: q.search, matchCase: q.caseSensitive, wholeWord: q.wholeWord, isRegex: q.regexp };
        })
      : null;
    this.composing = false;
    this.resetStart();
    this.history.resetCursor();
  }

  private detach(): void {
    if (!this.panel) return;
    // 关闭面板时查找框里的词也进历史(VSCode 同)
    if (this.input) this.history.add(this.input.value);
    this.unregisterInput?.();
    this.unregisterInput = null;
    this.panel.removeEventListener('keydown', this.onPanelKeyDownCapture, true);
    this.panel.removeEventListener('keyup', this.onPanelKeyUpCapture, true);
    this.panel.removeEventListener('click', this.onPanelClickCapture, true);
    this.panel.removeEventListener('change', this.onToggleChange);
    this.panel.removeEventListener('input', this.onInput);
    this.panel.removeEventListener('compositionstart', this.onCompositionStart);
    this.panel.removeEventListener('compositionend', this.onCompositionEnd);
    this.inSelection?.closest('label')?.remove();
    this.preserveCaseInput?.closest('label')?.remove();
    this.inSelection = this.preserveCaseInput = null;
    this.input?.removeEventListener('keydown', this.onKeyDown);
    this.count?.remove();
    this.panel = this.input = this.replaceInput = this.count = null;
    this.cancelScan();
    this.query = null;
    this.moveOnType = null;
    this.ranges = [];
    this.complete = this.pending = this.capped = false;
  }

  /** 查找框 / 替换框的 input 事件:提交查询(查找框另重置历史游标、边输入边跳转);组字中不提交,等 compositionend。 */
  private readonly onInput = (event: Event): void => {
    const target = event.target;
    if (target !== this.input && target !== this.replaceInput) return;
    if (target === this.input) this.history.resetCursor();
    if (this.composing || (event as InputEvent).isComposing) return;
    this.commit(target === this.input);
  };

  private readonly onCompositionStart = (): void => {
    this.composing = true;
  };

  private readonly onCompositionEnd = (event: CompositionEvent): void => {
    this.composing = false;
    const target = event.target;
    if (target === this.input || target === this.replaceInput) this.commit(target === this.input);
  };

  /** 组字中的 keyup 止于面板(捕获阶段):默认面板在 keyup 时提交查询,组字中不提交。 */
  private readonly onPanelKeyUpCapture = (event: KeyboardEvent): void => {
    if (this.composing || isImeComposing(event)) event.stopPropagation();
  };

  /** 点击 / 空格翻转追加的 toggle(勾选态再由 render 按实际状态同步:没有非空选区时开不了在选区中查找)。 */
  private readonly onToggleChange = (event: Event): void => {
    const target = event.target;
    if (target === this.inSelection) toggleFindInSelection(this.view);
    else if (target === this.preserveCaseInput) this.togglePreserveCase();
    else return;
    this.render();
  };

  /**
   * 组字中(拼音 / 日文 / 韩文输入法)的按键止于面板(捕获阶段,查找框与替换框都在面板内):Esc 是取消组字、Enter 是确认候选、
   * 方向键是选候选,不能冒泡到默认面板的 keydown(runScopeHandlers 命中 Escape → closeSearchPanel 关掉整个查找条、
   * Enter → 查找下一个)或全局热键。不 preventDefault,输入法照常处理。VSCode 查找框同样不把组字按键当面板键。
   */
  private readonly onPanelKeyDownCapture = (event: KeyboardEvent): void => {
    if (isImeComposing(event)) {
      event.stopPropagation();
      return;
    }
    const target = event.target as Element | null;
    if (event.key === 'Tab') {
      this.focusByTab(event, target);
      return;
    }
    // 查找框 / 替换框里的回车一律在这里处理:默认面板的 keydown 对没被面板键表处理的回车(不看修饰键)调它自己的 findNext /
    // findPrevious / replaceNext,绕开这里的跳转(计数、历史、空匹配前进)与替换逻辑(一次一处、保留大小写、正则转义)。
    // 带 ⌥ / ⌃ / ⌘ 的先交给面板键表(⌥Enter 选中全部、⌘⌥Enter 全部替换…)。查找框:回车 / ⇧回车 = 下一个 / 上一个,其余不做
    // (VSCode 查找框只绑定无修饰 Enter / ⇧Enter)。替换框:回车 / ⇧回车 = 替换(同按钮);mac ⌘Enter = 全部替换(VSCode 替换框
    // 获焦时的 editor.action.replaceAll);其余不做(VSCode 的 Ctrl+Enter 在多行框里插入换行,这里的单行输入框插不了)。
    if (event.key !== 'Enter' || target?.tagName !== 'INPUT') return;
    const isFind = target === this.input;
    if (!isFind && target.getAttribute('name') !== 'replace') return;
    const modified = event.altKey || event.ctrlKey || event.metaKey;
    const handled = modified && runScopeHandlers(this.view, event, 'search-panel');
    event.preventDefault();
    event.stopPropagation();
    if (handled) return;
    if (isFind) {
      if (modified || !this.input) return;
      this.history.add(this.input.value);
      // 计数已完整:用已数到的匹配跳转,不再让默认面板的 findNext 重新整篇搜索(罕见词在大文档上一次 ~0.5s);空匹配前进见 stepMatch
      this.navigate(event.shiftKey ? -1 : 1);
    } else if (!modified) this.replace();
    else if (event.metaKey && !event.altKey && !event.ctrlKey && !event.shiftKey && detectPlatform() === 'mac') this.replaceAll();
  };

  /**
   * 查找框 / 替换框与选项之间的 Tab 顺序(VSCode findWidget 的 Tab / ⇧Tab 处理):查找框 Tab → 替换框(有替换框时),否则区分大小写;
   * 替换框 Tab → 区分大小写、⇧Tab → 查找框;区分大小写 ⇧Tab → 替换框(有时);正则 Tab → 保留大小写(有替换框时)。
   * 其余按 DOM 顺序。带 ⌥ / ⌃ / ⌘ 的不处理。
   */
  private focusByTab(event: KeyboardEvent, target: Element | null): void {
    if (event.altKey || event.ctrlKey || event.metaKey || !this.panel) return;
    const option = (name: string) => this.panel?.querySelector<HTMLInputElement>(`input[name="${name}"]`) ?? null;
    let next: HTMLInputElement | null = null;
    if (target === this.input) next = event.shiftKey ? null : (this.replaceInput ?? option('case'));
    else if (target === this.replaceInput) next = event.shiftKey ? this.input : option('case');
    else if (target === option('case')) next = event.shiftKey ? this.replaceInput : null;
    else if (target === option('re')) next = event.shiftKey ? null : this.preserveCaseInput;
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  /**
   * 面板「下一个 / 上一个 / 替换 / 全部替换 / 全部」按钮:同查找框 / 替换框回车、⌘⌥Enter、⌥Enter(捕获阶段截住按钮自己的 onclick;
   * 全部替换要按保留大小写改写,全部要能选空匹配、按范围与主选区规则选,见 selectAllFound)。
   */
  private readonly onPanelClickCapture = (event: MouseEvent): void => {
    const name = (event.target as Element | null)?.closest?.('button')?.getAttribute('name');
    if (name !== 'next' && name !== 'prev' && name !== 'replace' && name !== 'replaceAll' && name !== 'select') return;
    event.stopPropagation();
    if (name === 'replace') this.replace();
    else if (name === 'replaceAll') this.replaceAll();
    else if (name === 'select') this.selectAll(true);
    else this.navigate(name === 'next' ? 1 : -1);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (isImeComposing(event) || event.altKey || event.ctrlKey || event.metaKey) return;
    const input = this.input;
    if (!input) return;
    if (event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const term = event.key === 'ArrowUp' ? this.history.previous(input.value) : this.history.next();
    if (term === undefined) return;
    // 同输入:提交并从起点跳到第一个匹配(VSCode 历史翻页经 inputBox.onDidChange,同 findOnType)
    input.value = term;
    this.commit(true);
    announceHistoryValue(term, input.ownerDocument);
  };
}

const findWidgetPlugin = ViewPlugin.fromClass(FindWidget);

// ── 编辑器组内换 tab(VSCode findController.onDidChangeModel)──────────────────────────────────────────────────────
//
// VSCode 每个编辑器组一个代码编辑器控件,换 tab 只换模型:查找词 / 替换词留在控件的查找状态上,部件原本显示则换文件后以不抢焦点
// 方式重新显示(_start:NoFocusChange、不从选区带入);大小写 / 全字 / 正则 / 保留大小写存在工作区存储(StorageScope.WORKSPACE),
// 换模型时读回 —— 各编辑器共享。Continuo 每个 tab 一个视图(切 tab 按 tab 重挂),查找状态在各自的 EditorState 里:这里按组记下
// 部件是否显示与查找词 / 替换词,选项在窗口内共享(内存,不落盘);组内新视图挂载时套用(restoreGroupFind)。
// 只用于 CodeEditor(代码文件 + Markdown 源码模式,经 groupFindSync);Markdown 编辑模式与其代码块不参与。

interface SharedFindOptions {
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
  readonly regexp: boolean;
  readonly preserveCase: boolean;
}
// 按组的状态放在视图状态缓存里,随组移除一并丢弃(dropEditorViewStatesOfGroups);换文件夹时全部丢弃(workspace.store setRoot)
let sharedFindOptions: SharedFindOptions | null = null;

/** 视图所在编辑器组(只有 groupFindSync 挂上的视图有)。 */
const findGroupFacet = Facet.define<string, string | null>({ combine: (values) => values[0] ?? null });

function rememberGroupFind(view: EditorView): void {
  const groupId = view.state.facet(findGroupFacet);
  if (groupId === null) return;
  const q = getSearchQuery(view.state);
  groupFindStates.set(groupId, { open: searchPanelOpen(view.state), search: q.search, replace: q.replace });
  sharedFindOptions = {
    caseSensitive: q.caseSensitive,
    wholeWord: q.wholeWord,
    regexp: q.regexp,
    preserveCase: view.plugin(findWidgetPlugin)?.preservingCase ?? false,
  };
}

/** CodeEditor 用:按编辑器组 groupId 记下查找部件状态(面板开关 / 查询变化时)。 */
export function groupFindSync(groupId: string): Extension {
  return [
    findGroupFacet.of(groupId),
    EditorView.updateListener.of((update) => {
      const { startState, state } = update;
      if (searchPanelOpen(startState) === searchPanelOpen(state) && getSearchQuery(startState).eq(getSearchQuery(state))) return;
      rememberGroupFind(update.view);
    }),
  ];
}

/**
 * 组内新视图挂载后调用(切 tab / 关 tab 后换到下一个 / Markdown 切回源码模式):套用本组记下的查找词 / 替换词与窗口共享的选项,
 * 清掉在选区中查找的范围(VSCode 换模型 searchScope = null);本组部件开着 → 不移焦点地打开面板,关着 → 关掉复用状态里开着的面板。
 * 本组还没用过查找 → 只套用选项(都没有则不动)。
 */
export function restoreGroupFind(view: EditorView): void {
  const groupId = view.state.facet(findGroupFacet);
  if (groupId === null) return;
  const entry = groupFindStates.get(groupId);
  const options = sharedFindOptions;
  if (!entry && !options) return;
  // 先于下面的派发:派发时 groupFindSync 会按视图当前值重记共享选项
  if (options) view.plugin(findWidgetPlugin)?.setPreserveCase(options.preserveCase);
  if (entry?.open && !searchPanelOpen(view.state)) openSearchPanelKeepFocus(view);
  const q = getSearchQuery(view.state);
  const next = withQuery(q, {
    ...(entry ? { search: entry.search, replace: entry.replace } : null),
    ...(options ? { caseSensitive: options.caseSensitive, wholeWord: options.wholeWord, regexp: options.regexp } : null),
  });
  const effects: StateEffect<unknown>[] = [];
  if (!next.eq(q)) effects.push(setSearchQuery.of(next));
  if (findInSelectionActive(view.state)) effects.push(setFindScope.of(null));
  if (effects.length) view.dispatch({ effects });
  if (entry && !entry.open && searchPanelOpen(view.state)) closeSearchPanel(view);
}

/** 打开查找面板而不移焦点(默认面板挂载时全选查找框会把焦点移进去):还给原焦点;原焦点已不在(旧视图刚卸载)则移出查找框。 */
function openSearchPanelKeepFocus(view: EditorView): void {
  const doc = view.dom.ownerDocument;
  const active = doc.activeElement;
  const editorFocused = view.hasFocus;
  openSearchPanel(view);
  if (editorFocused) view.focus();
  else if (active instanceof HTMLElement && active !== doc.body && active.isConnected) {
    if (active !== doc.activeElement) active.focus();
  } else {
    const input = view.dom.querySelector<HTMLElement>('.cm-search [main-field]');
    if (input && input === doc.activeElement) input.blur();
  }
}

/** 测试用:清掉按组记下的查找部件状态与共享选项。 */
export function clearGroupFindStates(): void {
  groupFindStates.clear();
  sharedFindOptions = null;
}

/**
 * 查找下一个 / 上一个(⌘G / ⇧⌘G、F3 等经命令注册表的入口):计数已完整时用已数到的匹配跳转(VSCode 匹配数在上限内时用装饰跳转),
 * 否则搜索(见 stepMatch)。面板关着时先打开(焦点留在编辑区,查找词为空时带入光标处单词)再跳(见 matchFind)。
 */
export const findNextMatch: Command = (view) => matchFind(view, 1);
export const findPreviousMatch: Command = (view) => matchFind(view, -1);

/** 选中所有匹配(VSCode editor.action.selectAllMatches ⌥Enter;查找面板开着时,焦点回到编辑区)。 */
export const selectAllMatches: Command = (view) => view.plugin(findWidgetPlugin)?.selectAll(true) ?? false;
/** 查找面板里 ⇧⌘L:按查找条件选中所有匹配(VSCode isFindWidgetSearch 时的 selectHighlights),焦点留在面板。 */
const selectAllMatchesInPanel: Command = (view) => view.plugin(findWidgetPlugin)?.selectAll(false) ?? false;
/** 全部替换(VSCode editor.action.replaceAll ⌘⌥Enter;查找面板开着时)。 */
export const replaceAllMatches: Command = (view) => view.plugin(findWidgetPlugin)?.replaceAll() ?? false;
/** 切换保留大小写(VSCode togglePreserveCase ⌥⌘P;查找面板开着时)。 */
export const togglePreserveCase: Command = (view) => view.plugin(findWidgetPlugin)?.togglePreserveCase() ?? false;
/** 测试用:查找面板是否在保留大小写。 */
export const preserveCaseActive = (view: EditorView): boolean => view.plugin(findWidgetPlugin)?.preservingCase ?? false;

/**
 * 查找面板补强(面板计数等 + 选项切换键)。计数插件 Prec.lowest:排在面板插件之后更新,打开面板的那次更新里面板 DOM 已在。
 */
const findWidgetCore: Extension = [
  // literal:非正则查询按字面量(默认面板 commit 丢掉的 literal 由 findScopeSync 补回);scrollToMatch:CodeMirror 自己的
  // findNext / findPrevious 也按视口外居中滚动
  search({ literal: true, scrollToMatch: (range, view) => revealMatch(view, range) }),
  // 非正则查询的查找高亮(searchHighlighter 的固定合并余量配不上长查找词的扫描余量,见 literal-search)。Prec.low 同原插件
  //(选区相同文本高亮是 Prec.lowest,在它外层,见 codemirror-selection-match)
  Prec.low(literalSearchHighlighter),
  keymap.of([
    { key: 'Alt-c', mac: 'Mod-Alt-c', run: toggleSearchOption('caseSensitive'), scope: 'editor search-panel' },
    { key: 'Alt-w', mac: 'Mod-Alt-w', run: toggleSearchOption('wholeWord'), scope: 'editor search-panel' },
    { key: 'Alt-r', mac: 'Mod-Alt-r', run: toggleSearchOption('regexp'), scope: 'editor search-panel' },
    { key: 'Alt-l', mac: 'Mod-Alt-l', run: toggleFindInSelection, scope: 'editor search-panel' },
    { key: 'Alt-p', mac: 'Mod-Alt-p', run: togglePreserveCase, scope: 'editor search-panel' },
    // VSCode selectAllMatches(⌥Enter)/ replaceAll(⌘⌥Enter):查找控件可见时编辑区与查找控件里都生效
    { key: 'Alt-Enter', run: selectAllMatches, scope: 'editor search-panel' },
    { key: 'Mod-Alt-Enter', run: replaceAllMatches, scope: 'editor search-panel' },
    // 查找框 / 替换框里的 ⇧⌘L:按查找条件选中所有匹配(编辑区里的 ⇧⌘L 仍是命令注册表的 selectHighlights)
    { key: 'Mod-Shift-l', run: selectAllMatchesInPanel, scope: 'search-panel' },
  ]),
  findScopeField,
  findScopeSync,
  Prec.lowest(findWidgetPlugin),
];

/**
 * CodeEditor 用:替换键不在键表里 —— 查找 / 替换 / 查找下一个·上一个经命令注册表分发(可改键,见 editor-text-commands;
 * BDD: src/__tests__/editor-find-keybindings/)。一个常量:同一编辑器重复引入时 CodeMirror 去重。
 */
export const codeEditorFind: Extension = findWidgetCore;

/**
 * Markdown 代码块(Crepe 的 CodeMirror,不经命令注册表)用:另带替换键(VSCode:mac ⌥⌘F,Windows / Linux Ctrl+H);
 * ⌘F / ⌘G / F3 由 Crepe 自带的 CodeMirror basicSetup 查找键表处理。
 */
export const codeMirrorFind: Extension = [
  findWidgetCore,
  keymap.of([{ key: 'Ctrl-h', mac: 'Mod-Alt-f', run: openReplacePanel, scope: 'editor search-panel', preventDefault: true }]),
  // ⌘F 带入光标处单词(VSCode seedSearchStringFromSelection):压过 basicSetup 查找键表的 openSearchPanel
  Prec.high(keymap.of([{ key: 'Mod-f', run: openFindPanel, scope: 'editor search-panel', preventDefault: true }])),
];
