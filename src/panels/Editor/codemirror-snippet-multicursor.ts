// 多光标接受片段补全(语言包的 snippetCompletion:JS / TS `for` `while` `if`、Python `def` 等):每个与主光标前缀相同的光标处都展开,
// 跳转位跨所有插入处同步(Tab / ⇧Tab 各处一起跳,同一跳转位各处一起编辑)。
// 对齐 VSCode SnippetController2.insert → SnippetSession.createEditsAndSnippetsFromSelections(各选区按 overwriteBefore / After
// 扩展后插入,各处按自己所在行调整缩进,跳转位分组同步)。CodeMirror snippet()(@codemirror/autocomplete)只改主光标那段并把选区换成
// 主光标处的第一个跳转位,其余光标被丢掉、输到一半的前缀残留。
// 做法:接受补全的事务(带 pickedCompletion,completion.apply 是函数)只改了主光标那一段时,对其余前缀相同的光标(规则同
// insertCompletionText:相对主光标同样的替换范围、文字相同)各自在「光标在该处的同文档状态」上重放同一个 apply,收集各处的修改、
// 选区与片段会话,合成一个事务;片段会话合并为一个跨所有插入处的会话(同一跳转位多段 → Tab 时多光标)。
// 刻意差异:VSCode 前缀不同的光标处照样插入(只是不覆盖前缀);这里与 Continuo 普通补全(insertCompletionText)一致,前缀不同的光标
// 处不展开,这些光标随片段会话一起被替换掉(同上游单光标片段)。
// BDD: src/__tests__/editor-snippet-multicursor/

import {
  ChangeDesc,
  ChangeSet,
  EditorSelection,
  EditorState,
  StateEffect,
  Transaction,
  type ChangeSpec,
  type Extension,
  type SelectionRange,
  type StateEffectType,
} from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { pickedCompletion, snippet } from '@codemirror/autocomplete';

/** CodeMirror 片段会话(@codemirror/autocomplete 内部 ActiveSnippet,未导出)用到的形状。 */
interface SnippetSession {
  readonly ranges: readonly object[];
  map(changes: ChangeDesc): SnippetSession | null;
}

interface SnippetInternals {
  readonly setActive: StateEffectType<SnippetSession | null>;
  readonly Session: new (ranges: readonly object[], active: number) => SnippetSession;
}

let internals: SnippetInternals | null | undefined;

/**
 * 片段会话的 effect 类型与会话类(上游未导出):在空文档里插入一个两跳转位的片段,从它的事务里取。取不到(上游改了实现)→ null,
 * 多光标片段退回上游行为(只在主光标处展开)。
 */
function snippetInternals(): SnippetInternals | null {
  if (internals !== undefined) return internals;
  let tr: Transaction | null = null;
  snippet('${a}${b}')({ state: EditorState.create(), dispatch: (t) => (tr = t) }, null, 0, 0);
  const effect = (tr as Transaction | null)?.effects.find((e) => {
    const v = e.value as Partial<SnippetSession> | null;
    return !e.is(StateEffect.appendConfig) && Array.isArray(v?.ranges) && typeof v.map === 'function';
  }) as (StateEffect<SnippetSession> & { readonly type?: StateEffectType<SnippetSession | null> }) | undefined;
  internals =
    effect?.type && typeof effect.value.constructor === 'function'
      ? { setActive: effect.type, Session: effect.value.constructor as SnippetInternals['Session'] }
      : null;
  return internals;
}

/** 一处插入:修改、插入后的选区、片段会话(插入后文档的坐标)。 */
interface Insertion {
  readonly tr: Transaction;
  readonly selection: EditorSelection;
  readonly session: SnippetSession | null;
}

const multiCursorSnippetFilter = EditorState.transactionFilter.of((tr) => {
  const completion = tr.annotation(pickedCompletion);
  const start = tr.startState;
  if (!completion || typeof completion.apply !== 'function' || start.selection.ranges.length < 2) return tr;
  const edits: { from: number; to: number }[] = [];
  tr.changes.iterChangedRanges((from, to) => void edits.push({ from, to }));
  const { main } = start.selection;
  const edit = edits.length === 1 ? edits[0]! : null;
  // 只改了主光标那一段(片段补全);普通补全(insertCompletionText)/ Emmet 已经各处都改了
  if (!edit || edit.from > main.from || edit.to < main.to) return tr;
  const api = snippetInternals();
  if (!api) return tr;
  const fromOff = edit.from - main.from;
  const toOff = edit.to - main.from;
  const typed = start.sliceDoc(edit.from, edit.to);
  const sessionOf = (t: Transaction): SnippetSession | null =>
    (t.effects.find((e) => e.is(api.setActive))?.value as SnippetSession | null | undefined) ?? null;
  const insertions: Insertion[] = [];
  let mainIndex = 0;
  const taken = [edit];
  for (const r of start.selection.ranges) {
    if (r === main) {
      mainIndex = insertions.length;
      insertions.push({
        tr,
        selection: tr.selection ?? EditorSelection.single(tr.changes.mapPos(main.head, 1)),
        session: sessionOf(tr),
      });
      continue;
    }
    const from = r.from + fromOff;
    const to = r.from + toOff;
    if (from < 0 || to > start.doc.length || start.sliceDoc(from, to) !== typed) continue;
    if (taken.some((o) => from < o.to && o.from < to)) continue;
    // 光标在该处的同文档状态上重放同一个 apply(snippet() 只读 state.selection.main 与 dispatch)
    const at = start.update({ selection: EditorSelection.create([r]) }).state;
    let captured: Transaction | null = null;
    try {
      completion.apply({ state: at, dispatch: (t: Transaction) => (captured ??= t) } as unknown as EditorView, completion, from, to);
    } catch {
      return tr;
    }
    const other = captured as Transaction | null;
    if (!other) return tr;
    taken.push({ from, to });
    insertions.push({
      tr: other,
      selection: other.selection ?? EditorSelection.single(other.changes.mapPos(r.head, 1)),
      session: sessionOf(other),
    });
  }
  if (insertions.length < 2) return tr;
  // 各处修改互不重叠且按文档顺序,一次线性合成(逐个 compose 是 O(n²),第 310 轮)
  const specs: ChangeSpec[] = [];
  for (const ins of insertions) ins.tr.changes.iterChanges((from, to, _f, _t, insert) => void specs.push({ from, to, insert }));
  const changes = ChangeSet.of(specs, start.doc.length);
  const ranges: SelectionRange[] = [];
  const sessionRanges: object[] = [];
  let mainRange = 0;
  let sessions = true;
  let shift = 0; // 本处之前各处插入造成的长度差
  insertions.forEach((ins, i) => {
    // 其余各处修改在本处插入后文档里的映射:本处的选区 / 跳转位都在本处插入的文字内(或其两端),其余修改都在它之外且不重叠,
    // 等价于整体平移本处之前的长度差(每处各合成一次其余修改是 O(n²),整体 O(n³),第 310 轮)
    const len = ins.tr.changes.newLength;
    const rest = ChangeDesc.fromJSON(shift >= 0 ? [0, shift, len, -1] : [-shift, 0, len + shift, -1]);
    shift += ins.tr.changes.newLength - ins.tr.changes.length;
    if (i === mainIndex) mainRange = ranges.length;
    for (const r of ins.selection.map(rest).ranges) ranges.push(r);
    const mapped = ins.session?.map(rest) ?? null;
    if (mapped) sessionRanges.push(...mapped.ranges);
    else sessions = false;
  });
  // 合并后的会话放回原位(上游顺序:会话在前、首次使用时挂片段扩展的 appendConfig 在后)
  const session = sessions ? api.setActive.of(new api.Session(sessionRanges, 0)) : null;
  const effects = tr.effects.flatMap((e) => (e.is(api.setActive) ? (session ? [session] : []) : [e]));
  return {
    changes,
    selection: EditorSelection.create(ranges, mainRange),
    effects,
    scrollIntoView: tr.scrollIntoView,
    annotations: [pickedCompletion.of(completion), Transaction.userEvent.of(tr.annotation(Transaction.userEvent) ?? 'input.complete')],
  };
});

/** 多光标片段补全(随 codeEditorBasicSetup / Markdown 代码块的 basicSetup 挂上)。 */
export const multiCursorSnippetCompletion: Extension = multiCursorSnippetFilter;
