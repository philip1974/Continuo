// ⌘D(添加下一个匹配,editor.action.addSelectionToNextFindMatch)/ ⇧⌘L(选择所有匹配,editor.action.selectHighlights)的分片版本。
// CodeMirror 的 selectNextOccurrence / selectSelectionMatches 一次 SearchCursor 扫到结果为止:词在文档里不再出现时就是整篇
// (8.7 MB 日志实测约 0.5s 卡住)。这里与 ⌘F 计数同一套分片(find-match-scan / codemirror-find 的 SCAN_SLICE_MS):先在当前按键里扫
// 一个时间片 —— 小文档就此扫完,行为与 CodeMirror 原命令逐项相同(同一结果);扫不完的分片排到后续宏任务。扫描期间用户的操作
//(点击 / 方向键 / 输入 / 删除 / 撤销 / 拖放 / Esc)作废扫描 —— VSCode 这两条命令是同步的,扫完前用户什么都做不了,结果不会落在用户
// 之后的操作上;非用户事务(外部追加、后台解析、光标跟随)只看文档变化:改动在已扫过的部分之后(日志追加)→ 接着扫,否则按命令
// 重扫 / 作废。语义照抄 @codemirror/search(src/selection-match.ts 的 findNextOccurrence /
// selectNextOccurrence、src/search.ts 的 selectSelectionMatches),区分大小写 / 整词按 VSCode(multicursor.ts
// MultiCursorSession.create / getSelectionSearchOptions,selectedTextMatchMode 默认 findOptions):从空光标开始(⌘D 选中光标处
// 单词起的这一串 ⌘D,以及空光标 ⇧⌘L 与其后接着的 ⌘D)整词 + 区分大小写,编辑区失焦即结束;从已有选区开始按查找控件的
// 「区分大小写 / 全字匹配」(默认都关)。匹配本身按 VSCode TextModel.findNextMatch / findMatches(转义后的 `u` 正则,不区分大小写
// 加 `i`;按原文、不做 NFKD,见 literal-search),不用 CodeMirror 的 SearchCursor(NFKD + 逐字符 toLowerCase)。光标处单词与
// 整词边界按 VSCode wordSeparators(codemirror-word-operations wordAtPosition、literal-search wordBoundaryTest),不按 CodeMirror
// wordAt / charCategorizer(语言包 wordChars)。
// BDD: src/__tests__/editor-text-commands/、src/__tests__/editor-word-navigation/

import { EditorView, ViewPlugin, keymap, type Command, type ViewUpdate } from '@codemirror/view';
import {
  EditorSelection,
  Prec,
  StateEffect,
  StateField,
  type ChangeSet,
  type EditorState,
  type Extension,
  type SelectionRange,
  type Text,
} from '@codemirror/state';
import { getSearchQuery, setSearchQuery } from '@codemirror/search';
import { literalCursor, wordBoundaryTest } from './literal-search';
import { wordAtPosition } from './codemirror-word-operations';
import { withoutGoalColumns } from './codemirror-cursor-undo';
import { SELECT_ALL_MAX, findScopeRanges, revealMatch } from './codemirror-find';

/** 每个时间片(与 ⌘F 计数的 SCAN_SLICE_MS 一致)。 */
const SLICE_MS = 8;
/** 块大小(UTF-16 码元;同 find-match-scan 的 LITERAL_CHUNK)。 */
const CHUNK = 32 * 1024;

export interface OccurrenceScanOptions {
  /** 测试用。 */
  readonly chunk?: number;
  readonly sliceMs?: number;
  readonly now?: () => number;
}

interface Match {
  readonly from: number;
  readonly to: number;
}

/** 匹配选项(VSCode MultiCursorSession 的 matchCase / wholeWord)。 */
interface MatchOptions {
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
}

/** 从空光标开始的那串 ⌘D(VSCode isDisconnectedFromFindController):整词 + 区分大小写。 */
const WORD_SESSION: MatchOptions = { matchCase: true, wholeWord: true };

/**
 * ⌘D / ⇧⌘L 从空光标选中单词后留下的会话(VSCode MultiCursorSession,选区被别的操作改动 / 文档变化 / 编辑区失焦即结束):记下当时的
 * 文档与选区对象,之后的 ⌘D / ⇧⌘L 仍是同一个文档与选区对象(没有任何事务设过选区、改过文档)→ 仍按整词 + 区分大小写。按对象判断:
 * 用户重新选中同一段文字也算改了选区(VSCode 同)。
 */
const wordSessions = new WeakMap<EditorView, { doc: Text; selection: EditorSelection }>();

function inWordSession(view: EditorView): boolean {
  const s = wordSessions.get(view);
  return s !== undefined && s.doc === view.state.doc && s.selection === view.state.selection;
}

/** 编辑区失焦结束会话(VSCode _beginSessionIfNeeded 里 onDidBlurEditorText → _endSession)。 */
const sessionTracker = ViewPlugin.define(() => ({}), {
  eventHandlers: {
    blur(_e, view) {
      wordSessions.delete(view);
      selectionSessions.delete(view);
      return false;
    },
  },
});

/**
 * 从非空选区开始的 ⌘D 会话:记下搜索串与加完后的文档 / 选区。选区与文档都没变时接着按这个搜索串找下一个,不再比较各选区文字
 *(VSCode 只在没有会话时 modelRangesContainSameText;不区分大小写时 `ΚΟΣ` 能匹配 `κοσ`,两者整段小写后却不相等)。
 */
const selectionSessions = new WeakMap<
  EditorView,
  { doc: Text; selection: EditorSelection; text: string; options: MatchOptions; optionChanges: number }
>();

/** 查找控件的大小写 / 整词选项变过几次(VSCode 会话监听 onFindReplaceStateChange 的 matchCase / wholeWord,切过去再切回来也结束)。 */
const matchOptionChanges = StateField.define<number>({
  create: () => 0,
  update(value, tr) {
    for (const e of tr.effects) {
      if (!e.is(setSearchQuery)) continue;
      const before = getSearchQuery(tr.startState);
      if (e.value.caseSensitive !== before.caseSensitive || e.value.wholeWord !== before.wholeWord) value++;
    }
    return value;
  },
});

function recordWordSession(view: EditorView): void {
  if (!view.plugin(sessionTracker)) {
    view.dispatch({ effects: StateEffect.appendConfig.of(sessionTracker) });
  }
  wordSessions.set(view, { doc: view.state.doc, selection: view.state.selection });
}

/** 从已有选区开始:会话中 → 整词 + 区分大小写;否则按查找控件的选项(VSCode getSelectionSearchOptions,findOptions)。 */
function selectionMatchOptions(view: EditorView): MatchOptions {
  if (inWordSession(view)) return WORD_SESSION;
  const q = getSearchQuery(view.state);
  return { matchCase: q.caseSensitive, wholeWord: q.wholeWord };
}

/** 各选区文本是否相同时按 matchCase 比较的文本(VSCode modelRangesContainSameText 同样整段 toLowerCase)。 */
const comparable = (text: string, o: MatchOptions): string => (o.matchCase ? text : text.toLowerCase());

/** changes 里最靠前的改动起点(旧文档坐标);没有改动 → Infinity。 */
function firstChangedPos(changes: ChangeSet): number {
  let min = Number.POSITIVE_INFINITY;
  changes.iterChangedRanges((fromA) => {
    if (fromA < min) min = fromA;
  });
  return min;
}

/**
 * [from, to] 内文本 text 的匹配,按位置升序、不重叠 —— 与 `literalCursor(doc, text, matchCase, from, to, test)` 逐个 next()
 * 的序列相同(大小写 / 整词按 options),但按块推进,可在块之间停下。整词判断看匹配两侧的文档字符(在块外也看得到)。
 */
class SlicedMatches {
  private pos: number;
  private lastTo: number;
  private readonly buffered: Match[] = [];

  constructor(
    private state: EditorState,
    private readonly text: string,
    private readonly options: MatchOptions,
    from: number,
    private to: number,
    private readonly chunk: number,
  ) {
    this.pos = from;
    this.lastTo = from;
  }

  /** 下一个匹配;null = 没有了;undefined = 到 deadline 还没找到(下次接着找)。至少扫一块。 */
  next(deadline: number, now: () => number): Match | null | undefined {
    for (;;) {
      const m = this.buffered.shift();
      if (m) return m;
      if (this.pos >= this.to) return null;
      this.scanChunk();
      if (this.buffered.length === 0 && now() >= deadline) return undefined;
    }
  }

  /**
   * 文档变了(changes:旧 → 新):改动全在已判定的位置之后(典型:日志在末尾持续追加)→ 已得结果原样有效(其前文本没变),范围
   * 到文档末尾的跟着延伸,从 `已判定位置 − 2·text 长度` 接着扫(接住跨改动边界的新匹配);改动落在已扫过的部分 → false(要重扫)。
   */
  remap(changes: ChangeSet, state: EditorState): boolean {
    const min = firstChangedPos(changes);
    if (min < Math.max(this.pos, this.lastTo)) return false;
    if (min <= this.to) {
      this.to = this.to === this.state.doc.length ? state.doc.length : changes.mapPos(this.to, 1);
      this.pos = Math.max(this.lastTo, this.pos - this.text.length * 2);
    }
    this.state = state;
    return true;
  }

  // 一块 [start, end):cursor 范围向后多延伸,接住起点在块内、终点越过块尾的匹配;起点 >= end 的留给下一块。延伸取 text 长度的
  // 两倍(大小写折叠逐码点比较,匹配与 text 等长;留余量)。
  private scanChunk(): void {
    const start = Math.max(this.pos, this.lastTo);
    const end = Math.min(this.to, start + this.chunk);
    const last = end >= this.to;
    const cursorTo = last ? this.to : Math.min(this.to, end + this.text.length * 2);
    const word = this.options.wholeWord ? wordBoundaryTest(this.state) : undefined;
    // VSCode 匹配语义(按原文、`u` 正则、不区分大小写加 `i`,见 literal-search)
    const cursor = literalCursor(this.state.doc, this.text, this.options.matchCase, start, cursorTo, word);
    for (cursor.next(); !cursor.done; cursor.next()) {
      const { from, to } = cursor.value;
      if (!last && from >= end) break;
      this.buffered.push({ from, to });
      this.lastTo = to;
    }
    this.pos = last ? this.to : end;
  }
}

/** 一次分片命令的搜索:step 跑到 deadline(undefined = 没扫完);remap 在文档变化时把进度迁到新文档(false = 作废)。 */
interface Scan<T> {
  step(deadline: number, now: () => number): T | undefined;
  remap(changes: ChangeSet, state: EditorState): boolean;
}

interface RunningScan {
  readonly id: string;
  readonly scan: Scan<unknown>;
  /** 扫描跟到的文档(每次文档变化 remap 后更新)。 */
  doc: Text;
  /** 发起时的选区,随文档变化映射(⇧⌘L:非用户事务改的选区也接受,见 followSelection)。 */
  selection: EditorSelection;
  /** true = 非用户事务改了选区(光标跟随等)时以新选区为准(结果整体替换选区,不依赖它);false(⌘D)= 选区是输入,保持发起时的。 */
  readonly followSelection: boolean;
  cancel: () => void;
}

/** 进行中的分片命令(每个视图至多一个):新命令取消旧的。 */
const running = new WeakMap<EditorView, RunningScan>();

/** 用户操作的事务类型:扫描期间出现任何一个 → 作废(结果不能迟到改写用户之后的选区)。 */
const USER_EVENTS = ['select', 'input', 'delete', 'undo', 'redo', 'move'] as const;

function cancelRunning(view: EditorView): void {
  const entry = running.get(view);
  if (!entry) return;
  entry.cancel();
  running.delete(view);
}

/**
 * 扫描期间:用户事务 → 作废;其余事务的文档变化 → remap(大文档后台解析、外部追加时光标跟随末尾派发的选区 / effect 事务不作废)。
 * 分片命令第一次转入后台时按需 appendConfig 挂到视图上(同 foldEnclosing 按需挂 codeFolding)。
 */
const onScanUpdate = (u: ViewUpdate): void => {
  const entry = running.get(u.view);
  if (!entry) return;
  if (u.transactions.some((tr) => USER_EVENTS.some((e) => tr.isUserEvent(e)))) {
    cancelRunning(u.view);
    return;
  }
  if (u.docChanged) {
    if (u.startState.doc !== entry.doc || !entry.scan.remap(u.changes, u.state)) {
      cancelRunning(u.view);
      return;
    }
    entry.doc = u.state.doc;
    entry.selection = entry.selection.map(u.changes);
  }
  if (entry.followSelection && u.selectionSet) entry.selection = u.state.selection;
};
const scanTracker: Extension = [
  EditorView.updateListener.of(onScanUpdate),
  // Esc 不一定派发事务(单个光标时 simplifySelection 不动作),按键本身就作废;不消费按键(照常关查找条 / 折叠多选区)
  EditorView.domEventHandlers({
    keydown(e, view) {
      if (e.key === 'Escape') cancelRunning(view);
      return false;
    },
  }),
];

/**
 * 分片执行 scan:当前调用里先跑一个时间片,扫完直接 apply(同步,与原命令相同);否则排到后续宏任务接着扫。用户事务作废进行中的
 * 扫描,非用户事务的文档变化 remap(迁移或作废);扫完时 apply 拿当前视图状态与映射后的发起选区。同一命令、同一文档与选区下已在进行 → 不重复开
 *(按住 ⌘D 连按,原命令也是在同一状态上算出同一个结果)。
 */
function runSliced<T>(
  view: EditorView,
  id: string,
  scan: Scan<T>,
  apply: (result: T, selection: EditorSelection) => boolean,
  opts: OccurrenceScanOptions,
  followSelection: boolean,
): boolean {
  const now = opts.now ?? (() => performance.now());
  const sliceMs = opts.sliceMs ?? SLICE_MS;
  const prev = running.get(view);
  if (prev && prev.id === id && prev.doc === view.state.doc && prev.selection.eq(view.state.selection)) return true;
  prev?.cancel();
  running.delete(view);
  const selection = view.state.selection;
  const first = scan.step(now() + sliceMs, now);
  if (first !== undefined) return apply(first, selection);
  if (!view.state.facet(EditorView.updateListener).includes(onScanUpdate)) {
    view.dispatch({ effects: StateEffect.appendConfig.of(scanTracker) });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const entry: RunningScan = {
    id,
    scan,
    doc: view.state.doc,
    selection,
    followSelection,
    cancel: () => clearTimeout(timer),
  };
  const tick = (): void => {
    if (running.get(view) !== entry) return;
    if (view.state.doc !== entry.doc || !view.dom.isConnected) {
      running.delete(view);
      return;
    }
    const r = scan.step(now() + sliceMs, now);
    if (r === undefined) {
      timer = setTimeout(tick, 0);
      return;
    }
    running.delete(view);
    apply(r, entry.selection);
  };
  running.set(view, entry);
  timer = setTimeout(tick, 0);
  return true;
}

/**
 * 最后一个选区之后的下一个匹配,到尾绕回开头(终点不越过最后一个选区的起点);绕回后跳过已选中的。同 @codemirror/search
 * findNextOccurrence,大小写 / 整词按 options(CodeMirror 原命令:区分大小写,选区恰是一个完整单词时只认整词)。文档变化:改动全在
 * 最后一个选区之后 → 两段各自迁移(到尾那段延伸到新末尾,绕回后仍先扫它新增的部分 —— 新内容里的匹配排在绕回之前);改动在选区
 * 或其之前 → 作废(选区是这条命令的输入)。
 */
function nextOccurrenceScan(state0: EditorState, text: string, options: MatchOptions, chunk: number): Scan<Match | null> {
  let state = state0;
  const { ranges } = state.selection;
  const lastRange = ranges[ranges.length - 1]!;
  const forward = new SlicedMatches(state, text, options, lastRange.to, state.doc.length, chunk);
  let wrapped: SlicedMatches | null = null;
  const accept = (m: Match, cycled: boolean): boolean => !(cycled && ranges.some((r) => r.from === m.from));
  return {
    step(deadline, now) {
      for (;;) {
        const f = forward.next(deadline, now);
        if (f === undefined) return undefined;
        if (f !== null) {
          if (accept(f, false)) return f;
          continue;
        }
        // 上界是最后一个选区的起点(不是起点 − 1,那样终点恰在起点的匹配永远加不上;已选中的由 accept 跳过)
        wrapped ??= new SlicedMatches(state, text, options, 0, lastRange.from, chunk);
        const m = wrapped.next(deadline, now);
        if (m === undefined) return undefined;
        if (m === null) return null;
        if (accept(m, true)) return m;
      }
    },
    remap(changes, next) {
      // 改动紧贴选区末尾也作废:wordAt / 整词判断看得到选区后一个字符
      if (firstChangedPos(changes) <= lastRange.to) return false;
      if (!forward.remap(changes, next) || (wrapped !== null && !wrapped.remap(changes, next))) return false;
      state = next;
      return true;
    },
  };
}

/**
 * ⌘D:选区为空 → 选中光标处单词(不搜索;单个空光标时开始整词 + 区分大小写的会话);否则把下一个匹配加为选区并滚到那里。
 * 同 @codemirror/search selectNextOccurrence,大小写 / 整词见文件头。
 */
export function selectNextOccurrenceSliced(view: EditorView, opts: OccurrenceScanOptions = {}): boolean {
  const { state } = view;
  const { ranges } = state.selection;
  if (ranges.some((r) => r.from === r.to)) {
    // 有空光标:只把空的扩成所在单词(按 VSCode wordSeparators,getConfiguredWordAtPosition),非空选区不动,不搜索。
    // Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
    // src/vs/editor/contrib/multicursor/browser/multicursor.ts(MultiCursorSelectionController.addSelectionToNextFindMatch /
    // _expandEmptyToWord、MultiCursorSession.create)。CodeMirror selectNextOccurrence → selectWord 按语言包 wordChars 取词,
    // 且会把非空选区也换成其头部单词。
    const mixed = ranges.some((r) => r.from !== r.to);
    const next = EditorSelection.create(
      ranges.map((r) => {
        const word = r.empty ? wordAtPosition(state.doc, r.head) : null;
        return word ? EditorSelection.range(word.from, word.to) : r;
      }),
      state.selection.mainIndex,
    );
    if (next.eq(state.selection)) return false;
    // 原样保留的光标也不再带目标列(VSCode _expandEmptyToWord 经 setSelections,剩余列清零)
    const plain = withoutGoalColumns(next);
    view.dispatch(mixed ? { selection: plain, userEvent: 'select' } : { selection: plain });
    // 单个空光标开始的会话(混合时各选区文字必不相同,不成会话)
    if (!mixed && ranges.length === 1) recordWordSession(view);
    return true;
  }
  const options = selectionMatchOptions(view);
  const session = options === WORD_SESSION;
  const prev = selectionSessions.get(view);
  // 按对象判断(选区被别的操作设过即结束,⌘U 再 ⇧⌘U 回到同样的选区也算);查找控件的大小写 / 整词选项变了也结束(VSCode 同);失焦见 sessionTracker
  const continued =
    !session &&
    prev !== undefined &&
    prev.doc === state.doc &&
    prev.selection === state.selection &&
    prev.options.matchCase === options.matchCase &&
    prev.options.wholeWord === options.wholeWord &&
    prev.optionChanges === (state.field(matchOptionChanges, false) ?? 0);
  const text = continued ? prev.text : state.sliceDoc(ranges[0]!.from, ranges[0]!.to);
  const key = comparable(text, options);
  if (!continued && ranges.some((r) => comparable(state.sliceDoc(r.from, r.to), options) !== key)) return false;
  return runSliced(
    view,
    'next',
    nextOccurrenceScan(state, text, options, opts.chunk ?? CHUNK),
    (m, selection) => {
      if (!m) return false;
      // 扫描期间用户改了选区 → 不再往(已不存在的)旧选区上加
      if (!view.state.selection.eq(selection)) return false;
      // 新匹配在视口外居中、视口内不滚(VSCode _applySessionResult → revealRangeInCenterIfOutsideViewport;⇧⌘L 不滚,同 VSCode selectAll)
      const added = EditorSelection.range(m.from, m.to);
      // 已有光标不再带目标列(VSCode _applySessionResult 经 setSelections,剩余列清零)
      view.dispatch(
        view.state.update({ selection: withoutGoalColumns(selection.addRange(added, false)), effects: revealMatch(view, added) }),
      );
      if (session) recordWordSession(view);
      else {
        if (!view.plugin(sessionTracker)) view.dispatch({ effects: StateEffect.appendConfig.of(sessionTracker) });
        if (view.state.field(matchOptionChanges, false) === undefined) {
          view.dispatch({ effects: StateEffect.appendConfig.of(matchOptionChanges) });
        }
        selectionSessions.set(view, {
          doc: view.state.doc,
          selection: view.state.selection,
          text,
          options,
          optionChanges: view.state.field(matchOptionChanges),
        });
      }
      return true;
    },
    opts,
    false,
  );
}

/**
 * 选中 [from, to) 文本的全部出现处(超过 1000 个不做;word = 单个空光标时取的光标处单词,此时不做也要选中该词,同原命令先选词)。
 * 在选区中查找开着时只取范围内的匹配(VSCode MultiCursorSession.selectAll(searchScope));范围内没有 → 选区不变。
 * 非用户事务的文档变化:改动全在已扫过的部分之后 → 接着扫;否则对新文档从头重扫(同一文本)。非用户事务的选区变化不作废(结果
 * 整体替换选区);用户事务作废。
 */
function selectAllMatches(view: EditorView, from: number, to: number, word: boolean, opts: OccurrenceScanOptions): boolean {
  const chunk = opts.chunk ?? CHUNK;
  const text = view.state.sliceDoc(from, to);
  // 单个空光标取的单词 → 整词 + 区分大小写;已有选区 / 多个光标 → 会话 / 查找控件选项(见文件头)
  const options = word ? WORD_SESSION : selectionMatchOptions(view);
  let target = { from, to };
  let matches = new SlicedMatches(view.state, text, options, 0, view.state.doc.length, chunk);
  let found: SelectionRange[] = [];
  let main = -1;
  const scan: Scan<SelectionRange[] | null> = {
    step(deadline, now) {
      for (;;) {
        const m = matches.next(deadline, now);
        if (m === undefined) return undefined;
        if (m === null) return found;
        // 在选区中查找开着 → 只要范围内的匹配(VSCode MultiCursorSession.selectAll(findState.searchScope))
        const scope = findScopeRanges(view.state);
        if (scope && !scope.some((r) => m.from >= r.from && m.to <= r.to)) continue;
        if (found.length >= SELECT_ALL_MAX) return null;
        // 主选区:第一个与原选区相交(含相接)的匹配(VSCode MultiCursorSelectionController.selectAll intersectRanges)
        if (main < 0 && m.from <= target.to && m.to >= target.from) main = found.length;
        found.push(EditorSelection.range(m.from, m.to));
      }
    },
    remap(changes, state) {
      target = { from: changes.mapPos(target.from, 1), to: changes.mapPos(target.to, -1) };
      if (!matches.remap(changes, state)) {
        matches = new SlicedMatches(state, text, options, 0, state.doc.length, chunk);
        found = [];
        main = -1;
      }
      return true;
    },
  };
  return runSliced(
    view,
    'all',
    scan,
    (ranges, selection) => {
      // 选区不是扫描认定的那个(用户事务本该已作废扫描;兜底)→ 不改写
      if (!view.state.selection.eq(selection)) return false;
      if (!ranges) {
        if (word && target.to > target.from) {
          view.dispatch({ selection: EditorSelection.single(target.from, target.to) });
          recordWordSession(view);
        }
        return false;
      }
      // 全字匹配开着、选区本身不在单词边界上且别处也没有 → 不改选区(VSCode 同:没有匹配不动)
      if (ranges.length === 0) return false;
      view.dispatch(view.state.update({ selection: EditorSelection.create(ranges, Math.max(0, main)), userEvent: 'select.search.matches' }));
      // 整词 + 区分大小写的会话(空光标起 / 已在会话中)延续到之后的 ⌘D(VSCode selectAll 经 _beginSessionIfNeeded 开会话)
      if (options === WORD_SESSION) recordWordSession(view);
      return true;
    },
    opts,
    true,
  );
}

/**
 * 选中主选区文本的全部出现处(超过 1000 个不做)。同 @codemirror/search selectSelectionMatches,但多选区时不放弃:按主选区文字
 *(各选区文字不必相同),同 VSCode MultiCursorSelectionController.selectAll(会话按主选区建立)。
 */
export function selectSelectionMatchesSliced(view: EditorView, opts: OccurrenceScanOptions = {}): boolean {
  const { main } = view.state.selection;
  if (main.empty) return false;
  return selectAllMatches(view, main.from, main.to, false, opts);
}

/**
 * 选择所有匹配:主选区为空取光标处单词(VSCode MultiCursorSession.create;CodeMirror 的 selectSelectionMatches 要求已有选区)。
 * 单个空光标:整词 + 区分大小写匹配(VSCode 空光标会话;CodeMirror「选词 + selectSelectionMatches」不限整词);多个光标:按查找控件
 * 选项(VSCode 只有单个空光标才是脱离查找控件的会话)。不先派发选词事务:直接用单词范围开始扫描(大文档里扫描转入后台时,选区已是
 * 这个词)。
 */
export function selectHighlightsSliced(view: EditorView, opts: OccurrenceScanOptions = {}): boolean {
  const { selection } = view.state;
  if (!selection.main.empty) return selectSelectionMatchesSliced(view, opts);
  const word = wordAtPosition(view.state.doc, selection.main.head);
  if (!word) return false;
  return selectAllMatches(view, word.from, word.to, selection.ranges.length === 1, opts);
}

export const addSelectionToNextFindMatch: Command = (view) => selectNextOccurrenceSliced(view);

export const selectHighlights: Command = (view) => selectHighlightsSliced(view);

/**
 * 带 CodeMirror basicSetup、无法从中去掉其键表的编辑器(Markdown 代码块:Crepe 自带 basicSetup)用:⌘D / ⇧⌘L 压过其 searchKeymap
 * 的 selectNextOccurrence / selectSelectionMatches(按 NFKD 匹配:选中 `fe` 会加上 `fé`),与代码编辑器同一组命令。键总视为已处理
 *(本命令没找到时不落到原命令)。
 */
export const replaceBasicSetupOccurrenceKeys: Extension = Prec.high(
  keymap.of([
    { key: 'Mod-d', run: (view) => (addSelectionToNextFindMatch(view), true), preventDefault: true },
    { key: 'Mod-Shift-l', run: (view) => (selectHighlights(view), true), preventDefault: true },
  ]),
);
