// Markdown 源码模式的 Enter / Backspace(代替 lang-markdown 自带的 markdownKeymap;BDD: src/__tests__/markdown-source-continue-markup/)。
// - Enter:lang-markdown insertNewlineContinueMarkup 续写列表 / 引用标记;光标所在的列表项 / 引用在 GFM 脚注定义(markdown-fragment
//   的 FootnoteDefinition 容器)里时不续写,回退普通回车(insertNewlineAndIndent,沿用本行缩进)。lang-markdown 的续写只认引用 / 列表项
//   容器,补不出脚注定义的 4 列续行缩进(`[^1]: - a` 续出第 0 列的 `- `,micromark 里那是脚注之外的新列表);VSCode 内置 Markdown 回车
//   也不续写标记(markdown-basics language-configuration.json 无 onEnterRules)。脚注定义本身(段落)在列表 / 引用里时照常续写外层。
// - Backspace:lang-markdown deleteMarkupBackward 原样(删一层标记时保留脚注的续行缩进,脚注里也正确)。

import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown';
import { syntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { ChangeSet, EditorSelection, Prec, countColumn, type ChangeSpec, type EditorState, type Transaction } from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';

/** pos 处的列表项 / 引用是否在脚注定义里(同 lang-markdown getContext 自内向外找容器,代码围栏里不续写)。 */
function containerInFootnote(state: EditorState, pos: number): boolean {
  let container = false;
  for (let cur: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); cur; cur = cur.parent) {
    if (cur.name === 'FencedCode') return false;
    if (cur.name === 'ListItem' || cur.name === 'Blockquote') container = true;
    else if (cur.name === 'FootnoteDefinition' && container) return true;
  }
  return false;
}

/**
 * 列表项标记行上标记(含其后的空白与任务框)的宽度:`- ` 2、`10. ` 4、`- [ ] ` 6;认不出 → null。
 * 照抄 lang-markdown getContext 算 Context.to 的两条正则与「标记后空白过多减 4」(那之后是缩进代码)。
 */
function itemMarkerWidth(text: string, ordered: boolean): number | null {
  if (ordered) {
    const m = /^( *)\d+([.)])( *)/.exec(text);
    return m ? m[0].length - (m[3]!.length >= 4 ? 4 : 0) : null;
  }
  const m = /^( *)([-+*])( {1,4}\[[ xX]\])?( +)/.exec(text);
  return m ? m[0].length - (m[4]!.length > 4 ? 4 : 0) : null;
}

/**
 * pos 所在行是某列表项的续行(不是它的标记行)、有文字、且行首的缩进 / 标记字符不到该项正文的列 → 该行的缩进与引用标记
 *(新行沿用);否则 null。lang-markdown 6.5.0 在这种行上出错:行比标记短 → 当成空列表项,行首到光标整段删掉(`- a\nb|` 回车
 * 删掉 b);稍长 → 当成「已降级」,新行什么都不带(任务项的 2 列续行丢缩进、引用里的续行丢 `>`)。
 */
function lazyContinuationPrefix(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
  if (!/\S/.test(line.text)) return null;
  for (let cur: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); cur; cur = cur.parent) {
    if (cur.name === 'FencedCode') return null;
    // 容器(列表项 / 引用)里的缩进代码块:新行沿用本行缩进与引用标记(同顶层 `    code|` 回车);lang-markdown 把它当成列表项的
    // 普通续行,只补到正文列(`- a⏎⏎      code|` 续出 2 个空格,接着输入落到代码块外)
    // 列表项标记行本身就是缩进代码(`-     code|`):交给 lang-markdown 照常续出标记
    if (cur.name === 'CodeBlock') {
      const container = cur.parent;
      if (!container || container.name === 'Document') return null;
      if (container.name === 'ListItem' && state.doc.lineAt(container.from).number === line.number) return null;
      return /^[\s>]*/.exec(line.text)![0];
    }
    if (cur.name !== 'ListItem') continue;
    const first = state.doc.lineAt(cur.from);
    if (first.number === line.number) return null;
    const column = cur.from - first.from;
    const width = itemMarkerWidth(first.text.slice(column), cur.parent?.name === 'OrderedList');
    // 标记行认不出(标记后是制表符 / 只有标记):lang-markdown 的上下文里也没有这一项,它按外层项判断 → 接着看外层
    if (width === null) continue;
    const contentColumn = column + width;
    // 同 lang-markdown 的「未降级」判断:行首这些字符够到正文列的续行由它照常处理 —— 除非正文列之后没有字(只由数字 / 标点
    // 组成的续行 `- a` 下一行 `42`):那会被它当成空列表项删掉
    if (/\S/.test(line.text.slice(contentColumn)) && /^[\s\d.)\-+*>]*/.exec(line.text)![0].length >= contentColumn) return null;
    return /^[\s>]*/.exec(line.text)![0];
  }
  return null;
}

const continueMarkup = insertNewlineContinueMarkupCommand();

interface Renumber {
  readonly from: number;
  readonly to: number;
  readonly value: number;
}

/**
 * 重排后位数变了(9 → 10)的项:正文列之后的续行(子列表 / 段落)跟着移同样的列数,否则 `9. b⏎   - x` 重排成 `10. b⏎   - x`
 * 后子列表不再属于这一项。行首缩进按列算(制表符到 4 的倍数),引用标记 `>` 一并算进行首、移列插在它们之后。
 */
function renumberIndentChanges(state: EditorState, renumbers: readonly Renumber[]): ChangeSpec[] {
  const extra: ChangeSpec[] = [];
  const tree = syntaxTree(state);
  for (const r of renumbers) {
    const delta = String(r.value).length - (r.to - r.from);
    if (delta === 0) continue;
    let item: SyntaxNode | null = tree.resolveInner(r.from, 1);
    while (item && item.name !== 'ListItem') item = item.parent;
    if (!item) continue;
    const first = state.doc.lineAt(item.from);
    const column = item.from - first.from;
    const width = itemMarkerWidth(first.text.slice(column), true);
    if (width === null) continue;
    const last = state.doc.lineAt(item.to).number;
    for (let n = first.number + 1; n <= last; n++) {
      const line = state.doc.line(n);
      const lead = /^[ \t>]*/.exec(line.text)![0];
      if (!/\S/.test(line.text) || countColumn(lead, 4) < column + width) continue;
      const at = line.from + lead.length;
      if (delta > 0) extra.push({ from: at, insert: ' '.repeat(delta) });
      else if (/^ +$/.test(lead.slice(delta))) extra.push({ from: at + delta, to: at });
    }
  }
  return extra;
}

/** 多光标逐处续写(涉及有序编号时)的光标数上限。 */
const SEQUENTIAL_NUMBERING_LIMIT = 100;

/** lang-markdown 续写事务里的编号重排:不在光标行上的「纯数字 → 纯数字」替换。 */
function renumberEdits(state: EditorState, tr: Transaction, cursor: number): Renumber[] {
  const line = state.doc.lineAt(cursor);
  const out: Renumber[] = [];
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const after = inserted.toString();
    if ((fromA < line.from || fromA > line.to) && /^\d+$/.test(after) && /^\d+$/.test(state.doc.sliceString(fromA, toA))) {
      out.push({ from: fromA, to: toA, value: Number(after) });
    }
  });
  return out;
}

/** 懒续行上回车:换行 + 本行的缩进 / 引用标记(截到光标前)。 */
function lazyContinuation(state: EditorState, pos: number, prefix: string): Transaction {
  const line = state.doc.lineAt(pos);
  const insert = state.lineBreak + prefix.slice(0, Math.max(0, Math.min(prefix.length, pos - line.from)));
  return state.update({ changes: { from: pos, insert }, selection: EditorSelection.cursor(pos + insert.length) });
}

/** 单光标续写一次(lang-markdown);不是续写的位置 → null。 */
function continueAt(state: EditorState, pos: number): Transaction | null {
  let out: Transaction | null = null;
  const single = state.update({ selection: EditorSelection.cursor(pos) }).state;
  return continueMarkup({ state: single, dispatch: (t) => (out = t) }) ? out : null;
}

/** 各处在原文上各自续写的改动合在一起(有编号时不重排,免得各处的重排叠写乱)。 */
function independentContinue(
  state: EditorState,
  trs: readonly Transaction[],
  numbering: readonly Transaction[],
): { changes: ChangeSet; heads: number[] } {
  const { ranges } = state.selection;
  const specs: ChangeSpec[] = [];
  trs.forEach((tr, i) => {
    const skip = numbering.length === 0 ? [] : renumberEdits(state, tr, ranges[i]!.from);
    tr.changes.iterChanges((from, to, _fb, _tb, inserted) => {
      if (!skip.some((r) => r.from === from && r.to === to)) specs.push({ from, to, insert: inserted });
    });
  });
  const changes = state.changes(specs);
  return { changes, heads: ranges.map((r) => changes.mapPos(r.from, 1)) };
}

/**
 * 多光标续写。都不涉及有序编号(续出新编号或重排;无序列表、引用 —— 最常见)→ 各处在原文上各自续写、合在一起(同
 * lang-markdown,不重新解析)。涉及编号 → 从文档末尾往前逐处续写(同从下往上依次回车):每处的结构上下文在它之上不受后面各处影响,重排链与新续出的编号都看
 * 已经续写过的结果(lang-markdown 一次 changeByRange 里各处按原文各算编号、各自重排,同一序号的替换叠在一起写乱:
 * `2. |⏎3. b⏎3. |⏎44. c`)。任一处不是续写的位置 → null(同 lang-markdown:交给普通回车)。
 */
function continueMarkupEach(state: EditorState): { changes: ChangeSet; heads: number[] } | null {
  const ranges = state.selection.ranges;
  if (ranges.some((r) => !r.empty)) return null;
  const firstPass = ranges.map((r) => continueAt(state, r.from));
  if (firstPass.some((tr) => tr === null)) return null;
  const trs = firstPass as Transaction[];
  // 都不涉及有序编号 → 各处互不影响
  const numbering = trs.filter((tr, i) => {
    let ordered = false;
    tr.changes.iterChanges((_fa, _ta, _fb, _tb, inserted) => {
      if (/\d[.)]/.test(inserted.toString())) ordered = true;
    });
    return ordered || renumberEdits(state, tr, ranges[i]!.from).length > 0;
  });
  // 逐处续写每步都要重新解析被重排的列表(上百个光标在长有序列表里 → 秒级);超过上限退回各处独立续写、不重排(编号可能重复,
  // CommonMark 有序列表只看首项编号,渲染不受影响;不写乱)
  const independent = numbering.length === 0 || numbering.length > SEQUENTIAL_NUMBERING_LIMIT;
  if (independent) return independentContinue(state, trs, numbering);
  let cur = state;
  let total = ChangeSet.empty(state.doc.length);
  const heads: number[] = new Array<number>(ranges.length);
  for (let i = ranges.length - 1; i >= 0; i--) {
    // 后面各处的改动多在这一处之后,但可能删到它前后(lang-markdown 删光标前的行尾空白、两行空引用改上一行)→ 经已续写的各步映射
    const pos = total.mapPos(ranges[i]!.from, -1);
    // 下方各处续写后这一行可能成了懒续行 / 脚注里的列表(同单光标回车先做的判断)→ 按单光标回车的同一套分支
    let tr: Transaction | null = i === ranges.length - 1 ? trs[i]! : null;
    if (!tr && !containerInFootnote(cur, pos)) {
      const prefix = lazyContinuationPrefix(cur, pos);
      tr = prefix === null ? continueAt(cur, pos) : lazyContinuation(cur, pos, prefix);
    }
    if (!tr) {
      // 逐步重新解析没赶上(大文档)→ 退回各处在原文上独立续写
      if (!syntaxTreeAvailable(cur, pos)) return independentContinue(state, trs, numbering);
      // 下方各处续写后这里已不是续写的位置(同依次回车:这一下是普通回车)
      let plain: Transaction | null = null;
      insertNewlineAndIndent({ state: cur.update({ selection: EditorSelection.cursor(pos) }).state, dispatch: (t) => (plain = t) });
      if (!plain) return independentContinue(state, trs, numbering);
      tr = plain;
    }
    const extra = cur.changes(renumberIndentChanges(cur, renumberEdits(cur, tr, pos))).map(tr.changes);
    const step = tr.changes.compose(extra);
    for (let j = i + 1; j < ranges.length; j++) heads[j] = step.mapPos(heads[j]!, 1);
    heads[i] = extra.mapPos(tr.newSelection.main.head, 1);
    total = total.compose(step);
    if (i > 0) cur = cur.update({ changes: step }).state;
  }
  return { changes: total, heads };
}

/** 续写列表 / 引用标记;任一光标处的列表 / 引用在脚注定义里 → 不处理(交给普通回车)。 */
export const insertNewlineContinueMarkupOutsideFootnotes: Command = (view) => {
  const { state } = view;
  if (state.selection.ranges.some((r) => containerInFootnote(state, r.from))) return false;
  const prefixes = state.selection.ranges.map((r) => (r.empty ? lazyContinuationPrefix(state, r.from) : null));
  if (prefixes.every((p) => p === null)) {
    if (state.readOnly) return false;
    const done = continueMarkupEach(state);
    if (!done) return false;
    const { changes, heads } = done;
    view.dispatch(
      state.update({
        changes,
        selection: EditorSelection.create(
          heads.map((h) => EditorSelection.cursor(h)),
          state.selection.mainIndex,
        ),
        scrollIntoView: true,
        userEvent: 'input',
      }),
    );
    return true;
  }
  if (state.readOnly) return false;
  // 有光标在这种续行上:各光标都按「换行 + 本行的缩进 / 引用标记」(其余光标不续写标记;多光标混在两种行上很少见)
  let i = 0;
  view.dispatch(
    state.update(
      state.changeByRange((r) => {
        const prefix = prefixes[i++] ?? /^[\s>]*/.exec(state.doc.lineAt(r.from).text)![0];
        const insert = state.lineBreak + prefix.slice(0, Math.max(0, Math.min(prefix.length, r.from - state.doc.lineAt(r.from).from)));
        return { changes: { from: r.from, to: r.to, insert }, range: EditorSelection.cursor(r.from + insert.length) };
      }),
      { scrollIntoView: true, userEvent: 'input' },
    ),
  );
  return true;
};

/** 同 lang-markdown markdownKeymap 的装配(Prec.high),Enter 换成上面的命令。 */
export const markdownContinueMarkupKeymap = Prec.high(
  keymap.of([
    { key: 'Enter', run: insertNewlineContinueMarkupOutsideFootnotes },
    { key: 'Backspace', run: deleteMarkupBackward },
  ]),
);
