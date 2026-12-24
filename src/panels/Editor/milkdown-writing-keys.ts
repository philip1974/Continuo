// Markdown 编辑模式(Milkdown)的写作按键(BDD: src/__tests__/editor-markdown-writing-keys/):
//  - 选中文字后粘贴单个 URL → 给选区加链接(VSCode markdown.editor.pasteUrlAsFormattedLink;Typora / Obsidian 同),
//    而不是用 URL 替换选中文字。
//  - ⌘K / Ctrl+K → 打开 Crepe 的链接编辑框(Typora / Obsidian):光标 / 选区在链接里 → 编辑该链接地址;否则给选区加链接
//   (没有选区 → 插入地址本身作链接文字)。按键落在 ProseMirror 里由这里处理并 preventDefault,全局「清除终端」(mac ⌘K,
//    只作用于终端)不再收到(useCommandHotkeys 对编辑器里已处理的键让行)。
//  - 加链接(⌘K 链接框确认 / 粘贴 URL)后光标收到链接末尾,接着输入的文字不带链接(VSCode 粘贴成格式化链接后光标在插入内容
//    末尾;链接 mark 是 inclusive 的,不收起会替换掉链接文字、收起后不清 storedMarks 会把输入并进链接)。
//  - 编辑自动链接(裸链接 / `<url>`,文字 = 地址)的文字 → 地址跟随文字(milkdown-autolink-follow;输入法组字结束后补判)。
//  - 拆段(回车)落在空白前:新段段首的空格 / 制表符去掉(CommonMark 段首空白不属于内容;否则保存成 `&#x20;tail`,编辑器里
//    却显示成空格开头)。与回车同一步撤销。全角空格(U+3000)等不是 Markdown 空白,保留;落在行内代码里不删(代码内容)。
//  - 回车拆任务项:拆出的新项未勾选(上游复制原项的勾选;Typora / Obsidian / GitHub 新项未勾选)。
//  - 回车时选区跨块、prosemirror-commands splitBlock 会抛错(选区从标题开头跨进含表格的列表项):先删选区再照常回车,不抛错;两步同一事务、一次撤销。
//  - 表格里 Tab:下一格;最后一格 → 在表格末尾加一行并进入其首格(不再由缩进插件在格内插 4 个空格)。⇧Tab:上一格;首格 → 不动。
//  - 表格、代码块之外的 Tab 不插空格(Crepe 的缩进插件在光标处插 4 个空格,段首的保存成 `&#x20;   `、重新打开就没了;Typora 的 Tab
//    只是缩进列表):列表项里 → 缩进(sink;缩不进去 —— 首项 / 已到最深 —— 就不动),其余位置不动(按键仍被吞掉,焦点不离开编辑区)。
//    ⇧Tab 对称:列表项里反缩进(lift),其余位置不动、按键吞掉(此前段落里 ⇧Tab 把焦点移出编辑区;离开编辑区用 F6 / ⇧F6)。
//  - 光标在 `[文字](地址)` 链接边界(末尾 / 段首链接开头)→ 接着键入不并进链接(同 inclusive: false;自动链接除外)。
//  - 块级输入规则(`## ` / `- ` / `1. ` / `[ ] ` / `> `)后紧接退格 → 撤销规则、恢复原字符(先于 Milkdown 标题降级 / 列表项提升;
//    文末 trailing 补空段落、列表项节点视图原样重设选区时保留可撤销状态)。
//  - 引用里首个段落的段首退格 → 去掉引用(提升这一段;ProseMirror 默认 / Typora),不并进上一块(Milkdown core 的 Backspace 没有提升分支)。
//  - 表格编辑(格内粘贴压成一行、回车到下一行、行列快捷键、复制格子成 TSV、换格露出)见 milkdown-table-editing;⌥↑ / ⌥↓ 移动块 /
//    列表项 / 表格行、⌘Enter 切换任务勾选见 milkdown-block-move。

import { linkTooltipAPI, linkTooltipState } from '@milkdown/kit/component/link-tooltip';
import {
  blockquoteSchema,
  linkSchema,
  listItemSchema,
  paragraphSchema,
  splitListItemCommand,
} from '@milkdown/kit/preset/commonmark';
import { addRowWithAlignment } from '@milkdown/kit/preset/gfm';
import { commandsCtx, prosePluginsCtx, remarkCtx, SchemaReady } from '@milkdown/kit/core';
import type { Ctx, MilkdownPlugin } from '@milkdown/kit/ctx';
import { baseKeymap, joinBackward, lift, splitBlock } from '@milkdown/kit/prose/commands';
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import { undoInputRule } from '@milkdown/kit/prose/inputrules';
import { keydownHandler } from '@milkdown/kit/prose/keymap';
import type { Fragment, Mark, MarkType, Node as ProseNode } from '@milkdown/kit/prose/model';
import {
  AllSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Command,
  type EditorState,
  type Transaction,
} from '@milkdown/kit/prose/state';
import { pmLeafTextForTerminal } from './markdown-selection-registry';
import { AddMarkStep, canJoin, Mapping, ReplaceStep, StepMap } from '@milkdown/kit/prose/transform';
import { createAutolinkFollower, isAutolink, type ParseMarkdown } from './milkdown-autolink-follow';
import { goToNextCell, isInTable, selectedRect } from '@milkdown/kit/prose/tables';
import type { EditorView } from '@milkdown/kit/prose/view';
import { liftListItem, sinkListItem } from '@milkdown/kit/prose/schema-list';
import {
  pasteBlocksAsBlocks,
  pasteEditorCopyAsMarkdown,
  pasteRepairedSlice,
  normalizePastedTables,
  trimPreTrailingNewline,
} from './milkdown-paste';
import { lacksClipboardFocus } from './codemirror-clipboard';
import { moveBlock, toggleTaskItem } from './milkdown-block-move';
import {
  breaksTable,
  cellSelectionText,
  createCellReveal,
  cutAcrossTable,
  cellDepth,
  deleteSelectionAcrossTable,
  EXTERNAL_DOC_META,
  pasteIntoTableCell,
  typeAcrossTable,
  tableDeleteColumn,
  tableDeleteRow,
  tableEnter,
  tableInsertColumn,
  tableInsertRow,
} from './milkdown-table-editing';

/** 剪贴板纯文本是否单个 URL(两端空白忽略;中间不得有空白)。 */
export function pastedUrl(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  return /^(?:https?|ftp|file):\/\/\S+$/i.test(t) || /^mailto:[^\s@]+@\S+$/i.test(t) ? t : null;
}

/** 选区是否落在代码里(代码块 / 行内代码):那里粘贴 / ⌘K 照常。 */
function inCode(state: EditorState): boolean {
  const { $from, from, to } = state.selection;
  if ($from.parent.type.spec.code) return true;
  let code = false;
  state.doc.nodesBetween(from, Math.max(to, from + 1), (node) => {
    if (node.marks.some((m) => m.type.spec.code)) code = true;
  });
  return code;
}

/** 光标(在链接文字内部)/ 选区(整个落在链接里)所在的链接及其完整范围。 */
function linkAt(state: EditorState, type: MarkType): { mark: Mark; from: number; to: number } | null {
  const { $from, from, to, empty } = state.selection;
  if (!$from.sameParent(state.selection.$to)) return null;
  const parent = $from.parent;
  const start = $from.start();
  const runs: { mark: Mark; from: number; to: number }[] = [];
  parent.forEach((child, offset) => {
    const a = start + offset;
    const mark = type.isInSet(child.marks);
    if (!mark) return;
    const last = runs.at(-1);
    if (last && last.mark.eq(mark) && last.to === a) last.to = a + child.nodeSize;
    else runs.push({ mark, from: a, to: a + child.nodeSize });
  });
  return runs.find((r) => (empty ? r.from < from && from < r.to : r.from <= from && to <= r.to)) ?? null;
}

function openLinkEditor(ctx: Ctx, view: EditorView): boolean {
  if (!view.editable) return false;
  const { state } = view;
  if (inCode(state)) return false;
  const type = linkSchema.type(ctx);
  const api = ctx.get(linkTooltipAPI.key);
  const link = linkAt(state, type);
  if (link) api.editLink(link.mark, link.from, link.to);
  else api.addLink(state.selection.from, state.selection.to);
  return true;
}

function tableTab(ctx: Ctx, dir: 1 | -1, state: EditorState, dispatch?: EditorView['dispatch'], view?: EditorView): boolean {
  if (!isInTable(state)) return false;
  if (goToNextCell(dir)(state, dispatch)) return true;
  if (dir === -1 || !dispatch || !view) return true; // 首格 ⇧Tab:不动(不交给缩进插件)
  // 最后一格:加一行(对齐方式随表头列)后跳进新行首格
  const rect = selectedRect(state);
  dispatch(addRowWithAlignment(ctx, state.tr, rect, rect.bottom).scrollIntoView());
  goToNextCell(1)(view.state, view.dispatch);
  return true;
}

/**
 * 表格、代码块之外的 Tab / ⇧Tab:列表项里缩进 / 反缩进(做不到就不动),其余不动;都吞掉按键(Tab 不交给插空格的缩进插件,
 * ⇧Tab 不让浏览器把焦点移出编辑区 —— 离开编辑区用 F6 / ⇧F6,同 Tab)。
 */
function plainTab(ctx: Ctx, dir: 1 | -1, state: EditorState, dispatch?: EditorView['dispatch']): boolean {
  const { $from } = state.selection;
  if ($from.parent.type.spec.code) return false;
  const item = listItemSchema.type(ctx);
  for (let d = $from.depth; d > 0; d -= 1) {
    if ($from.node(d).type === item) {
      (dir === 1 ? sinkListItem : liftListItem)(item)(state, dispatch);
      return true;
    }
  }
  return true;
}

/**
 * 引用里首个段落的段首退格 → 把这段提升出引用(ProseMirror 默认 joinBackward 的 lift 分支;Typora 同)。Milkdown core 把 Backspace
 * 换成 joinTextblockBackward,没有这一支:上一块是段落时并进上一块(`para` + `> quoted` → `paraquoted`),文首引用退格无反应。
 * 只认段落(引用里的标题先由 Milkdown 降级);刚由输入规则变成引用时先由 undoInputRule 撤销(见 Backspace 键位)。
 * 切点(joinBackward 的 findCutBefore:往上第一个前面有兄弟的层级)前面也是引用时交给 joinBackward,合并两个引用
 * (`> a` + `> b` → `> a\n>\n> b`,同 ProseMirror 默认),其余提升。
 */
function liftQuoteStart(ctx: Ctx): Command {
  return (state, dispatch, view) => {
    const $cursor = state.selection instanceof TextSelection ? state.selection.$cursor : null;
    if (!$cursor || $cursor.parentOffset > 0 || $cursor.parent.type !== paragraphSchema.type(ctx)) return false;
    const d = $cursor.depth - 1;
    if (d < 1 || $cursor.node(d).type !== blockquoteSchema.type(ctx) || $cursor.index(d) !== 0) return false;
    for (let i = d - 1; i >= 0; i--) {
      if ($cursor.index(i) === 0) continue;
      // 切点前后两侧都是引用才合并(切点后若是脚注定义 / 列表等,joinBackward 会把整块包进上一个引用)
      const quote = blockquoteSchema.type(ctx);
      if ($cursor.node(i).child($cursor.index(i) - 1).type === quote && $cursor.node(i + 1).type === quote) {
        return joinBackward(state, dispatch, view);
      }
      break;
    }
    return lift(state, dispatch);
  };
}

/**
 * 输入规则(`## ` / `- ` / `1. ` / `> ` 等)之后不改内容的事务也会清空规则的可撤销状态(prosemirror-inputrules:任何改文档 /
 * 设选区的事务都清),紧接的退格不再恢复原字符:文末规则后 trailing 插件补空段落;列表项节点视图(Milkdown list-item-block)
 * 挂载后下一帧把选区原样再设一次。这批事务只是插件在文末插入块、或文档不变且选区与之前相同时,把可撤销状态原样设回(撤销按
 * 位置反做规则的步骤,文末插入不移动前面的位置)。
 */
function keepInputRuleUndo(trs: readonly Transaction[], old: EditorState, state: EditorState): Transaction | null {
  const harmless = trs.every((tr) => !tr.docChanged)
    ? state.selection.eq(old.selection)
    : trs.every(
        (tr) =>
          tr.getMeta('appendedTransaction') &&
          tr.steps.every((step, i) => step instanceof ReplaceStep && step.from === step.to && step.from === tr.docs[i]!.content.size),
      );
  if (!harmless) return null;
  let tr: Transaction | null = null;
  for (const plugin of state.plugins) {
    if (!(plugin.spec as { isInputRules?: boolean }).isInputRules) continue;
    const undoable: unknown = plugin.getState(old);
    if (undoable && !plugin.getState(state)) (tr ??= state.tr).setMeta(plugin, undoable);
  }
  return tr;
}

/** 光标收到 `pos`(链接末尾),之后输入不带链接 mark。 */
function collapseAfterLink(tr: Transaction, pos: number, type: MarkType): Transaction {
  const $pos = tr.doc.resolve(pos);
  return tr.setSelection(TextSelection.create(tr.doc, pos)).setStoredMarks(type.removeFromSet($pos.marks()));
}

/**
 * 光标落在 `[文字](地址)` 链接的边界上(链接末尾 / 段首链接的开头)且没有存储 mark → 存储 mark 去掉该链接,接着键入(含输入法
 * 组字、粘贴纯文本)的文字不并进链接:即 ProseMirror 对 inclusive: false 的 mark 的 ResolvedPos.marks 规则(prosemirror-schema-basic
 * 的链接、Obsidian / Typora 同)。上游 linkSchema 是 inclusive 的,自动链接(文字 = 地址)的地址跟随文字依赖它 → 只对文字 ≠ 地址的
 * 链接。输入法组字中的事务不动。
 */
function excludeLinkAtBoundary(ctx: Ctx, trs: readonly Transaction[], state: EditorState): Transaction | null {
  const $cursor = state.selection instanceof TextSelection ? state.selection.$cursor : null;
  if (!$cursor || $cursor.textOffset > 0 || state.storedMarks) return null;
  if (trs.some((tr) => tr.getMeta('composition') !== undefined)) return null;
  const { parent } = $cursor;
  const at = $cursor.nodeBefore ? $cursor.index() - 1 : $cursor.index();
  const node = parent.maybeChild(at);
  const mark = node && linkSchema.type(ctx).isInSet(node.marks);
  const other = $cursor.nodeBefore ? $cursor.nodeAfter : null;
  if (!mark || (other && mark.isInSet(other.marks))) return null;
  let text = '';
  for (let i = at; i >= 0 && mark.isInSet(parent.child(i).marks); i -= 1) text = (parent.child(i).text ?? '') + text;
  for (let i = at + 1; i < parent.childCount && mark.isInSet(parent.child(i).marks); i += 1) text += parent.child(i).text ?? '';
  if (isAutolink(text, String(mark.attrs.href), mark.attrs.title)) return null;
  return state.tr.setStoredMarks(mark.removeFromSet($cursor.marks()));
}

/**
 * ⌘K / 工具条的链接框确认:Crepe 在链接框(edit 模式)里对选区 addMark 后不动选区 → 收到链接末尾(没有选区时 Crepe 插入地址
 * 作链接文字,光标已在其后,只清掉接着输入会带上的链接)。只认链接框打开期间、恰好覆盖当前选区 / 止于光标的那一步加链接。
 */
function collapseConfirmedLink(ctx: Ctx, trs: readonly Transaction[], state: EditorState): Transaction | null {
  if (ctx.get(linkTooltipState.key).mode !== 'edit') return null;
  const type = linkSchema.type(ctx);
  const { from, to, empty } = state.selection;
  const added = trs.some((tr) =>
    tr.steps.some(
      (step) => step instanceof AddMarkStep && step.mark.type === type && step.to === to && (empty || step.from === from),
    ),
  );
  return added ? collapseAfterLink(state.tr, to, type) : null;
}

/**
 * 这批事务把文本块从中间拆开(回车:splitBlock / 列表项拆分,插入的只是块边界),拆点后紧跟空格 / 制表符,光标落在新块开头 →
 * 新块段首这段空白的范围(state.doc 里);否则 null。拆点在块首(新块是原来的整块)不算。
 */
function splitLeadingSpace(trs: readonly Transaction[], state: EditorState): { from: number; to: number } | null {
  const split = trs.some((tr) =>
    tr.steps.some((step, i) => {
      if (!(step instanceof ReplaceStep) || step.from !== step.to) return false;
      const { slice } = step;
      if (slice.openStart === 0 || slice.openEnd === 0 || slice.content.textBetween(0, slice.content.size) !== '') return false;
      const $pos = tr.docs[i]!.resolve(step.from);
      const after = $pos.nodeAfter;
      return $pos.parent.isTextblock && $pos.parentOffset > 0 && !!after?.isText && /^[ \t]/.test(after.text!);
    }),
  );
  if (!split) return null;
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  const first = $from.parent.firstChild;
  // 行内代码里的空格是代码内容(保存成 `` ` de` `` 原样读回),不删;强调 / 链接 / 删除线里的段首空格保存时被移到标记外、落在
  // 段首,重新打开即被 CommonMark 丢弃 → 照删(编辑器里与保存一致)
  if (first?.marks.some((m) => m.type.spec.code)) return null;
  const lead = first?.isText ? /^[ \t]+/.exec(first.text!)?.[0] : undefined;
  return lead ? { from: $from.pos, to: $from.pos + lead.length } : null;
}

/**
 * 回车时选区跨文本块、且 prosemirror-commands splitBlock 会抛错:先删掉选区,再按收起的光标回车(同之后的回车处理:表格格 →
 * tableEnter、列表项 → Milkdown splitListItem、其余 → baseKeymap 的回车),两步合成一个事务派发 —— 分两次派发、两处改动不相邻
 *(落点在标题开头,回车在它前面插空段)时 prosemirror-history 分成两组,要按两次 ⌘Z 才回原样(第九十三轮审计 A 组 2)。
 * splitBlock 删选区后按删除前的位置把块改回段落,选区从标题开头跨进含表格的列表项时那个位置已不是原块 → RangeError(上游,
 * 按键无反应)。不抛错的情形不动(照 splitBlock:删选区 → 在落点拆开)。
 */
function deleteBeforeFailingSplit(ctx: Ctx, state: EditorState, dispatch?: EditorView['dispatch']): boolean {
  const { selection } = state;
  if (!dispatch || !(selection instanceof TextSelection) || selection.empty || selection.$from.sameParent(selection.$to)) return false;
  try {
    splitBlock(state); // 不派发:只看会不会抛错
    return false;
  } catch {
    // 下面先删选区
  }
  const tr = state.tr.deleteSelection();
  // 删除后的状态(其他插件对删除追加的改动一并收进 tr,与之后回车的起点一致);删除被拦下(跨表格边界)→ 照旧交给之后的回车
  const { state: deleted, transactions } = state.applyTransaction(tr);
  if (transactions.length === 0) return false;
  for (const t of transactions.slice(1)) for (const step of t.steps) tr.step(step);
  const absorb = (t: Transaction): void => {
    for (const step of t.steps) tr.step(step);
    tr.setSelection(t.selection.map(tr.doc, StepMap.empty));
    if (t.storedMarksSet) tr.setStoredMarks(t.storedMarks);
  };
  void (tableEnter(ctx, deleted, absorb) || splitListItemUnchecked(ctx)(deleted, absorb) || baseKeymap.Enter!(deleted, absorb));
  dispatch(tr.scrollIntoView());
  return true;
}

/**
 * Milkdown splitListItem,拆出的新任务项未勾选(第一百三十五轮审计 B2;Typora / Obsidian / GitHub 同,Milkdown#2499):
 * prosemirror-schema-list 拆项时新项复制原项属性(含 `checked`),嵌套的空项移到外层时 Milkdown 给它外层项的属性。
 * 新项 = 光标所在的项;光标在有内容的项的项首时内容随光标留在下面那项,新项是上方的空项。非任务项(`checked` 为 null)不动。
 */
function splitListItemUnchecked(ctx: Ctx): Command {
  const split = ctx.get(commandsCtx).get(splitListItemCommand.key)();
  return (state, dispatch, view) => {
    const itemType = listItemSchema.type(ctx);
    const { $from, $to } = state.selection;
    let depth = $from.depth;
    while (depth > 0 && $from.node(depth).type !== itemType) depth -= 1;
    if (depth === 0) return false;
    const atItemStart = $from.parentOffset === 0 && $from.index(depth) === 0 && $to.pos < $from.end();
    const fix = (tr: Transaction): Transaction => {
      const $cursor = tr.selection.$from;
      let d = $cursor.depth;
      while (d > 0 && $cursor.node(d).type !== itemType) d -= 1;
      if (d === 0) return tr;
      let pos = $cursor.before(d);
      if (atItemStart) {
        const prev = tr.doc.resolve(pos).nodeBefore;
        if (prev?.type !== itemType) return tr;
        pos -= prev.nodeSize;
      }
      const item = tr.doc.nodeAt(pos);
      return item?.attrs.checked === true ? tr.setNodeMarkup(pos, undefined, { ...item.attrs, checked: false }) : tr;
    };
    return split(state, dispatch && ((tr) => dispatch(fix(tr))), view);
  };
}

/**
 * 光标在空段落里、它前后紧邻的都是同一种列表 → 删掉空段落并把两个列表并回一个,光标落到前一个列表末尾。
 * 回车两次退出列表会把列表拆成两段、中间留一个空段落;退格反悔时默认只删空段落,两段留成相邻的两个列表 —— 净改动为零,保存却
 * 把后半段标记改成 `4)` / `*`(Markdown 里相邻的两个列表须换标记),之后再加项编号重复。
 */
const joinListsAroundEmptyParagraph: Command = (state, dispatch) => {
  const $cursor = state.selection instanceof TextSelection ? state.selection.$cursor : null;
  if (!$cursor || $cursor.depth < 1 || $cursor.parent.type.name !== 'paragraph' || $cursor.parent.content.size > 0) return false;
  const d = $cursor.depth - 1;
  const container = $cursor.node(d);
  const index = $cursor.index(d);
  if (index === 0 || index === container.childCount - 1) return false;
  const before = container.child(index - 1);
  const after = container.child(index + 1);
  if (before.type !== after.type || !/^(?:bullet|ordered)_list$/.test(before.type.name)) return false;
  if (dispatch) {
    const pos = $cursor.before();
    const tr = state.tr.delete(pos, $cursor.after());
    if (!canJoin(tr.doc, pos)) return false;
    tr.join(pos);
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(pos), -1)).scrollIntoView());
  }
  return true;
};

/** 光标所在(各层)列表项里有已勾选的任务项:回车由 splitListItemUnchecked 拆;否则照旧交给 Milkdown 的列表项键位。 */
function enterInCheckedItem(ctx: Ctx): Command {
  return (state, dispatch, view) => {
    const itemType = listItemSchema.type(ctx);
    const { $from } = state.selection;
    if ($from.parent.type.spec.code) return false; // 代码块里的回车交给代码块
    for (let d = $from.depth; d > 0; d -= 1) {
      const node = $from.node(d);
      if (node.type === itemType && node.attrs.checked === true) return splitListItemUnchecked(ctx)(state, dispatch, view);
    }
    return false;
  };
}

/**
 * 有序列表从中间拆成两段(回车退出列表 / ⇧Tab 提出列表项 / 在列表中间插入块:prosemirror-transform 拆开外层节点时复制原节点
 * 属性)→ 后半段起始号(order)复制了前半段的,`5. a 6. b` 后没动过的 `7. c 8. d` 保存成 `5) c 6) d`。改为接着前半段编号:
 * 前半段起始号 + 前半段项数(第 324 轮 B4;Word / Google Docs 退出列表后后续项接着编号,c 仍是 7)。只认这批事务里由同一个原
 * 列表拆出、起始号仍是原列表起始号的后段;外部重载(EXTERNAL_DOC_META)、撤销 / 重做与不进撤销栈的
 * 事务不动。`base`:本插件这一轮已追加的
 * 事务(不改列表结构),在其上继续追加。
 */
function continueSplitOrderedLists(trs: readonly Transaction[], state: EditorState, base: Transaction | null): Transaction | null {
  const listType = state.schema.nodes.ordered_list;
  if (!listType || !trs.some((tr) => tr.docChanged)) return base;
  const skip = (tr: Transaction): boolean =>
    tr.getMeta(EXTERNAL_DOC_META) === true || tr.getMeta('addToHistory') === false || isHistoryTransaction(tr);
  if (trs.some(skip)) return base; // 撤销 / 重做照原样还原(撤销合并会把原本分开的两个列表映射回同一个)
  const forward = new Mapping();
  for (const tr of trs) forward.appendMapping(tr.mapping);
  const back = forward.invert();
  const oldDoc = trs[0]!.before;
  // 改动范围(state.doc 里)
  let from = state.doc.content.size;
  let to = 0;
  forward.maps.forEach((map, i) => {
    const rest = forward.slice(i + 1);
    map.forEach((_oldFrom, _oldTo, newFrom, newTo) => {
      from = Math.min(from, rest.map(newFrom, -1));
      to = Math.max(to, rest.map(newTo, 1));
    });
  });
  if (from > to) return base;
  /** state.doc 里 pos 处的有序列表的内容在这批事务之前所属的有序列表的起始位置;不在有序列表里 → -1。 */
  const origin = (pos: number): number => {
    const $old = oldDoc.resolve(back.map(pos + 1, 1));
    for (let d = $old.depth; d > 0; d -= 1) if ($old.node(d).type === listType) return $old.before(d);
    return -1;
  };
  const orders = new Map<number, number>(); // 本次改过起始号的列表(state.doc 位置 → 新起始号)
  let tr = base;
  state.doc.nodesBetween(from, Math.min(to + 1, state.doc.content.size), (node, pos, parent, index) => {
    if (node.type !== listType || !parent || index === 0) return true;
    const src = origin(pos);
    const old = src < 0 ? null : oldDoc.nodeAt(src);
    if (!old || node.attrs.order !== old.attrs.order || back.map(pos + 1, 1) === src + 1) return true;
    // 前面最近的、由同一原列表拆出的有序列表
    let p = pos;
    for (let i = index - 1; i >= 0; i -= 1) {
      const sibling = parent.child(i);
      p -= sibling.nodeSize;
      if (sibling.type !== listType || origin(p) !== src) continue;
      const order = (orders.get(p) ?? Number(sibling.attrs.order)) + sibling.childCount;
      orders.set(pos, order);
      tr ??= state.tr;
      tr.setNodeMarkup(tr.mapping.map(pos), undefined, { ...node.attrs, order });
      break;
    }
    return true;
  });
  return tr;
}

const writingKeysKey = new PluginKey('continuoMarkdownWritingKeys');

/** 选中文字后粘贴单个 URL → 给选区加链接(handlePaste)。 */
function pasteUrlAsLink(ctx: Ctx, view: EditorView, event: ClipboardEvent): boolean {
  if (!view.editable) return false;
  const { selection } = view.state;
  if (selection.empty || !(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to)) return false;
  const data = event.clipboardData;
  if (!data || data.files.length > 0) return false;
  const url = pastedUrl(data.getData('text/plain'));
  if (!url || inCode(view.state)) return false;
  const type = linkSchema.type(ctx);
  const tr = view.state.tr.addMark(selection.from, selection.to, type.create({ href: url }));
  view.dispatch(collapseAfterLink(tr, selection.to, type).scrollIntoView());
  return true;
}

function createWritingKeysPlugin(ctx: Ctx): Plugin {
  const keydown = keydownHandler({
    'Mod-k': (_state, _dispatch, view) => (view ? openLinkEditor(ctx, view) : false),
    Tab: (state, dispatch, view) => tableTab(ctx, 1, state, dispatch, view) || plainTab(ctx, 1, state, dispatch),
    'Shift-Tab': (state, dispatch, view) => tableTab(ctx, -1, state, dispatch, view) || plainTab(ctx, -1, state, dispatch),
    Enter: (state, dispatch, view) =>
      tableEnter(ctx, state, dispatch) || deleteBeforeFailingSplit(ctx, state, dispatch) || enterInCheckedItem(ctx)(state, dispatch, view),
    // 刚由输入规则转换 → 先撤销规则、恢复原字符(core 的 Backspace 链首也是 undoInputRule,但 Milkdown 标题降级 / 列表项提升
    // 键位排在它前面:`## ` 退格成一级标题、`- ` 退格丢掉 `-`)
    Backspace: (state, dispatch, view) =>
      undoInputRule(state, dispatch, view) || joinListsAroundEmptyParagraph(state, dispatch) || liftQuoteStart(ctx)(state, dispatch, view),
    'Mod-Enter': toggleTaskItem,
    'Mod-Alt-Enter': tableInsertRow(ctx, true),
    'Mod-Alt-Shift-Enter': tableInsertRow(ctx, false),
    'Mod-Shift-Backspace': tableDeleteRow,
    'Mod-Alt-Shift-Backspace': tableDeleteColumn,
    'Mod-Alt-Shift-ArrowRight': tableInsertColumn(true),
    'Mod-Alt-Shift-ArrowLeft': tableInsertColumn(false),
    'Alt-ArrowUp': moveBlock(-1),
    'Alt-ArrowDown': moveBlock(1),
    'Mod-Alt-ArrowUp': moveBlock(-1, true),
    'Mod-Alt-ArrowDown': moveBlock(1, true),
  });
  const CLIPBOARD_EVENTS = ['copy', 'cut', 'paste'] as const;
  // 链接框确认后 Crepe 在下一帧直接 DOM focus 编辑区(不经 view.focus,链接框聚焦期间 DOM 选区没跟着收起):这次聚焦时
  // 按 state 里已收起的选区写回 DOM 选区,否则随后的 selectionchange 把光标读成文首
  let resyncOnFocusUntil = 0;
  // 编辑自动链接的文字 → 地址跟随文字(见 milkdown-autolink-follow);按保存后重新打开的同一解析器(remark + GFM)认定链接
  const follower = createAutolinkFollower(
    () => linkSchema.type(ctx),
    () => {
      const remark = ctx.get(remarkCtx) as unknown as { parse: ParseMarkdown };
      return (markdown) => remark.parse(markdown);
    },
  );
  return new Plugin({
    key: writingKeysKey,
    view: (view) => {
      follower.setView(view);
      const reveal = createCellReveal();
      // 只读预览不处理按键(ProseMirror 只给可编辑视图跑 handleKeyDown / 基础键位),⌘A 会落到浏览器整页全选、混入界面文字。
      // 在预览根上捕获:代码块节点视图 stopEvent 恒 true,焦点在其工具按钮(复制 / 语言)时 handleDOMEvents 收不到按键;
      // 焦点在代码块编辑器(CodeMirror)里则交给它(只全选该块)。
      const onKeyDown = (event: KeyboardEvent): void => {
        if (view.editable || (event.target as Element | null)?.closest?.('.cm-editor')) return;
        if (previewKeys(view, event)) event.preventDefault();
      };
      // 随后 ⌘C:选区起点在代码块里时 copy 事件的目标落在代码块节点视图内,同样被 stopEvent 拦下、走浏览器默认复制(混入工具条
      // 「复制」等文字)。目标在代码块工具条(非 CodeMirror)时照 ProseMirror 的复制处理写入预览序列化。
      const onCopy = (event: ClipboardEvent): void => {
        const target = event.target as Element | null;
        if (view.editable || !event.clipboardData || view.state.selection.empty) return;
        if (!target?.closest?.('.milkdown-code-block') || target.closest('.cm-editor')) return;
        const { dom, text } = view.serializeForClipboard(view.state.selection.content());
        event.preventDefault();
        event.clipboardData.clearData();
        event.clipboardData.setData('text/html', dom.innerHTML);
        event.clipboardData.setData('text/plain', text);
      };
      // 编辑模式下焦点不在编辑器里(焦点在 tab / 树 / Modal,DOM 选区仍留在正文或代码块里,Chromium 照样把事件派给它)→
      // 复制 / 剪切 / 粘贴不作用于文档(同代码编辑器,见 codemirror-clipboard lacksClipboardFocus)。在根上捕获:先于代码块
      // CodeMirror 与 ProseMirror 自己的处理;焦点在代码块编辑器 / 其工具条输入框里(根内)照常。
      const onClipboard = (event: ClipboardEvent): void => {
        if (!view.editable || !lacksClipboardFocus(view.dom)) return;
        event.preventDefault();
        event.stopPropagation();
      };
      view.dom.addEventListener('keydown', onKeyDown, true);
      view.dom.addEventListener('copy', onCopy, true);
      for (const type of CLIPBOARD_EVENTS) view.dom.addEventListener(type, onClipboard, true);
      return {
        update: (v, prev) => reveal.update(v, prev),
        destroy: () => {
          view.dom.removeEventListener('keydown', onKeyDown, true);
          view.dom.removeEventListener('copy', onCopy, true);
          for (const type of CLIPBOARD_EVENTS) view.dom.removeEventListener(type, onClipboard, true);
          follower.setView(null);
        },
      };
    },
    appendTransaction: (trs, old, state) => {
      const append = (): Transaction | null => {
        const tr = collapseConfirmedLink(ctx, trs, state);
        if (!tr) {
          // 自动链接跟随只改 mark(位置不变),段首空白的删除并进同一事务
          const follow = follower.append(trs, old, state);
          const lead = splitLeadingSpace(trs, state);
          if (!lead) return follow;
          return (follow ?? state.tr).delete(lead.from, lead.to);
        }
        resyncOnFocusUntil = performance.now() + 1000;
        follower.reset();
        return tr;
      };
      return (
        continueSplitOrderedLists(trs, state, append()) ??
        keepInputRuleUndo(trs, old, state) ??
        excludeLinkAtBoundary(ctx, trs, state)
      );
    },
    // 跨表格边界的删除 / 输入 / 粘贴 / 剪切走下面的入口;其余路径(拖动移走选区、输入法组字等)改坏表格的事务不生效
    filterTransaction: (tr) => !breaksTable(tr),
    props: {
      handleDOMEvents: {
        cut: (view, event) => view.editable && cutAcrossTable(view, event),
        compositionend: (view) => {
          follower.compositionEnd(view);
          return false;
        },
        focus: (view) => {
          if (performance.now() < resyncOnFocusUntil) {
            resyncOnFocusUntil = 0;
            view.focus();
          }
          return false;
        },
      },
      handleKeyDown: (view, event) =>
        view.editable &&
        (((event.key === 'Backspace' || event.key === 'Delete') && deleteSelectionAcrossTable(view)) || keydown(view, event)),
      handleTextInput: (view, from, to, text) => view.editable && typeAcrossTable(view, from, to, text),
      // 跨表格边界的选区先删掉(行列结构不动),再按落点粘贴。选中文字粘贴 URL → 加链接;单元格里 → 压成一段行内内容;否则从代码
      // 编辑器复制来的内容按纯文本当 Markdown 解析(不用随附的高亮 HTML;见 milkdown-paste);开口节点内容不合 schema 的切片
      // 补全后粘贴(默认粘贴会抛错)
      handlePaste: (view, event, slice) => {
        if (view.editable) deleteSelectionAcrossTable(view);
        return (
          pasteUrlAsLink(ctx, view, event) ||
          pasteIntoTableCell(ctx, view, event) ||
          pasteEditorCopyAsMarkdown(ctx, view, event) ||
          pasteBlocksAsBlocks(view, event, slice) ||
          pasteRepairedSlice(view, slice)
        );
      },
      // 网页 HTML 里 `<pre>` 代码末尾的单个换行不成代码块里多出的空行(见 milkdown-paste)
      transformPastedHTML: (html, view) => normalizePastedTables(trimPreTrailingNewline(html), cellDepth(view.state.selection.$from) >= 0),
      // 复制多个单元格:纯文本写成 TSV;只读预览:纯文本为渲染文字(VSCode Markdown 预览是网页,复制得到所见文字,不是
      // Markdown 源码;见 renderedPlainText);其余('')交给剪贴板插件(编辑模式写 Markdown)。HTML 不变
      clipboardTextSerializer: (slice, view) =>
        cellSelectionText(view.state.selection) ?? (view.editable ? '' : renderedPlainText(slice.content)),
    },
  });
}

/**
 * 只读预览的按键:mod+A 只选中预览文档(VSCode Markdown 预览 ⌘A 只选预览内容)。先把 DOM 选区放进预览根(经 Tab 聚焦时 DOM 选区
 * 可能在别处,不可编辑视图只在 DOM 选区已在其中时才同步选区),再设 AllSelection,⌘C 走 clipboardTextSerializer。
 */
const previewKeys = keydownHandler({
  'Mod-a': (state, dispatch, view) => {
    view?.dom.ownerDocument.getSelection()?.selectAllChildren(view.dom);
    dispatch?.(state.tr.setSelection(new AllSelection(state.doc)));
    return true;
  },
});

/** 预览叶节点的所见文字:脚注引用显示为编号(label);其余同 pmLeafTextForTerminal(公式 `$…$` 源文字、图片 alt…)。 */
const previewLeafText = (node: ProseNode): string =>
  node.type.name === 'footnote_reference' ? String(node.attrs.label ?? '') : pmLeafTextForTerminal(node);

/**
 * 只读预览复制的纯文本(浏览器复制网页所见文字的近似):文本块内为文字(原子节点见 previewLeafText,硬换行为换行);表格行内单元格
 * 以 Tab 分隔、行以换行分隔(单元格内换行 / Tab 压成空格,同 cellSelectionText);列表项每项一行、项内各块换行;脚注定义前一行为编号;其余块之间空一行。
 * 无文字的块(分隔线等)不占行。`container`:content 所属节点类型名(递归用;顶层为空)。
 */
export function renderedPlainText(content: Fragment, container = ''): string {
  const parts: string[] = [];
  content.forEach((node) => {
    if (node.isText) parts.push(node.text ?? '');
    else if (node.isLeaf) parts.push(previewLeafText(node));
    else if (node.isTextblock) parts.push(node.textBetween(0, node.content.size, '\n', previewLeafText));
    // 脚注定义渲染为 dl > dt(编号)+ dd(内容),浏览器复制为编号一行、内容随后
    else if (node.type.name === 'footnote_definition')
      parts.push(`${String(node.attrs.label ?? '')}\n${renderedPlainText(node.content, node.type.name)}`);
    else parts.push(renderedPlainText(node.content, node.type.name));
  });
  if (container === 'table_row' || container === 'table_header_row')
    return parts.map((p) => p.replace(/[\t\r\n]+/g, ' ')).join('\t');
  if (container === 'table_cell' || container === 'table_header') return parts.join(' ');
  const lines = ['table', 'bullet_list', 'ordered_list', 'list_item'].includes(container);
  return parts.filter((p) => p !== '').join(lines ? '\n' : '\n\n');
}

/**
 * 排在所有 ProseMirror 插件最前(不用 $prose:它追加到末尾,粘贴会先被剪贴板插件按 Markdown 解析替换掉选区;
 * 表格 Tab 也须先于缩进插件)。
 */
export const markdownWritingKeys: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);
  const plugin = createWritingKeysPlugin(ctx);
  ctx.update(prosePluginsCtx, (ps) => [plugin, ...ps]);
  return () => ctx.update(prosePluginsCtx, (ps) => ps.filter((p) => p !== plugin));
};
