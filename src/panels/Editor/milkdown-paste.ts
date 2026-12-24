// Markdown 编辑模式(Milkdown)的粘贴(BDD: src/__tests__/editor-clipboard/):
//  - 粘贴前后各断开撤销(VSCode 粘贴 shouldPushStackElementBefore / After;prosemirror-history 默认把 500ms 内相邻的改动并成一组,
//    粘贴后紧接着打字会与粘贴一起被撤销)。粘贴事件开始时断一次;粘贴处理(剪贴板插件 / 加链接 / 默认粘贴)都是同步派发,
//    事件结束后的微任务里再断一次。
//  - 从代码编辑器复制来的内容(带 EDITOR_CLIPBOARD_MIME):照旧按纯文本当 Markdown 解析,不用随附的语法高亮 HTML ——
//    否则从源码模式复制的 `# 标题` 粘回编辑模式成了普通段落。
//  - 粘贴网页 HTML:图片的 title 只取 title 属性(上游 preset-commonmark 缺省回落到 alt,保存成 `![x](a.png "x")`);
//    代码块语言按常见网页约定取(`<pre data-language>` / `data-lang`、`<code class="language-*">` / `lang-*`),此前只认
//    Milkdown 自己的 data-language,别处的代码块语言丢失。只认语言名形状的值(字母数字与 + # . - _),其余忽略。`<pre>` 代码末尾的
//    单个换行去掉(见 trimPreTrailingNewline);首块是非段落块时按块插入、不并入光标所在段落(见 pasteBlocksAsBlocks)。
//  - 粘贴 HTML 表格:没有对齐的列不写成显式左对齐 `:-`(见 withCellAlignment)。
//  - 切片开口边上的节点内容不合 schema(跨相邻子列表复制)时补全后重试,不再整体失败(见 repairOpenSlice);切片里的表格只有
//    表头行(选区止于表头格)时补一行空数据行再粘贴,不再静默无反应(见 completeHeaderOnlyTables)。

import type { Ctx } from '@milkdown/kit/ctx';
import { parserCtx, schemaCtx } from '@milkdown/kit/core';
import { imageSchema } from '@milkdown/kit/preset/commonmark';
import {
  extendListItemSchemaForTask,
  strikethroughSchema,
  tableCellSchema,
  tableHeaderSchema,
} from '@milkdown/kit/preset/gfm';
import { isTextOnlySlice } from '@milkdown/kit/prose';
import { closeHistory } from '@milkdown/kit/prose/history';
import { DOMParser, DOMSerializer, Fragment, type Node as PmNode, Slice } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { EDITOR_CLIPBOARD_MIME } from './codemirror-clipboard';
import { cellDepth, cellSlice, replaceSelectionWithSlice } from './milkdown-table-editing';

/** 粘贴前后断开撤销的 ProseMirror 插件。 */
export function createPasteHistoryPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('continuoPasteHistory'),
    props: {
      handleDOMEvents: {
        paste: (view) => {
          if (!view.editable) return false;
          view.dispatch(closeHistory(view.state.tr));
          queueMicrotask(() => {
            if (!view.isDestroyed) view.dispatch(closeHistory(view.state.tr));
          });
          return false;
        },
      },
    },
  });
}

export const pasteHistoryBoundary = $prose(() => createPasteHistoryPlugin());

function dispatchSlice(view: EditorView, slice: Slice): boolean {
  try {
    view.dispatch(replaceSelectionWithSlice(view.state.tr, slice));
    return true;
  } catch {
    return false;
  }
}

const INVALID_CONTENT = 'Called contentMatchAt on a node with invalid content';

/**
 * 切片开口边上(openStart / openEnd 一路往下)内容开头不合 schema 的节点,前面补上必需的节点(fillBefore;如列表项缺的首段)。
 * 选区从一个列表项的子列表里开始(跨相邻的有序 + 无序子列表复制)时,复制出的切片里打开的列表项首子节点是列表,
 * prosemirror-transform 的 Fitter 对它求 contentMatchAt 抛错 —— 粘贴整体失败。补出的首节点是文字块时让它也打开
 *(空的打开节点被 Fitter 丢掉,不多出空段)。都合规 → 原切片;补不出 → null。
 */
export function repairOpenSlice(slice: Slice): Slice | null {
  let openStart = slice.openStart;
  let failed = false;
  const fix = (fragment: Fragment, depth: number, start: boolean, end: boolean): Fragment => {
    let changed = false;
    const children: PmNode[] = [];
    fragment.forEach((child, _offset, index) => {
      const onStart = start && index === 0 && depth <= slice.openStart;
      const onEnd = end && index === fragment.childCount - 1 && depth <= slice.openEnd;
      let next = child;
      if (onStart || onEnd) {
        let content = fix(child.content, depth + 1, onStart, onEnd);
        if (!child.type.contentMatch.matchFragment(content)) {
          const fill = child.type.contentMatch.fillBefore(content);
          if (!fill) failed = true;
          else {
            content = fill.append(content);
            // 补出的节点成了开头:开口深度到它为止(外层后算,外层补的覆盖内层的)
            if (onStart) openStart = fill.firstChild?.isTextblock ? depth + 1 : depth;
          }
        }
        if (content !== child.content) next = child.copy(content);
      }
      if (next !== child) changed = true;
      children.push(next);
    });
    return changed ? Fragment.from(children) : fragment;
  };
  const content = fix(slice.content, 1, true, true);
  if (failed) return null;
  return content === slice.content ? slice : new Slice(content, openStart, slice.openEnd);
}

/**
 * 切片里只有表头行的表格(选区从表格前延伸到表头格里止):补一行与表头同列数的空数据行,表格不再在切片末尾打开(第九十五轮审计
 * A 组)。schema 要求表格至少一行数据,默认粘贴收尾时补出的数据行没有格 —— 改坏表格的事务被拦下(breaksTable),粘贴静默无反应。
 * 没有这样的表格 → 原切片。
 */
export function completeHeaderOnlyTables(slice: Slice): Slice {
  let openEnd = slice.openEnd;
  const fix = (fragment: Fragment, depth: number, onEnd: boolean): Fragment => {
    let changed = false;
    const children: PmNode[] = [];
    fragment.forEach((child, _offset, index) => {
      const last = onEnd && index === fragment.childCount - 1;
      let next = child;
      if (child.type.spec.tableRole === 'table' && child.childCount === 1) {
        const header = child.firstChild!;
        const rowType = child.type.contentMatch.matchType(header.type)?.defaultType;
        const cellType = rowType?.contentMatch.defaultType;
        const cells = Array.from({ length: Math.max(1, header.childCount) }, () => cellType?.createAndFill());
        const row = cells.every(Boolean) ? rowType!.createAndFill(null, cells as PmNode[]) : null;
        if (row) {
          next = child.copy(child.content.addToEnd(row));
          if (last && openEnd >= depth) openEnd = depth - 1;
        }
      } else if (!child.isTextblock && child.childCount > 0) {
        const content = fix(child.content, depth + 1, last);
        if (content !== child.content) next = child.copy(content);
      }
      if (next !== child) changed = true;
      children.push(next);
    });
    return changed ? Fragment.from(children) : fragment;
  };
  const content = fix(slice.content, 1, true);
  return content === slice.content ? slice : new Slice(content, slice.openStart, openEnd);
}

/**
 * 粘贴的切片开口边上有内容不合 schema 的节点、默认粘贴因此抛 contentMatchAt 错(内容不变、报页面错误)→ 补全后重试;切片里有只含
 * 表头行的表格 → 补上数据行后粘贴(见 completeHeaderOnlyTables)(handlePaste;不归自己 → false)。只接这两种;默认粘贴能放下
 * 就仍走默认。
 */
export function pasteRepairedSlice(view: EditorView, slice: Slice): boolean {
  if (!view.editable) return false;
  const completed = completeHeaderOnlyTables(slice);
  const repaired = repairOpenSlice(completed);
  if (repaired === null || repaired === slice) return false;
  if (completed === slice) {
    try {
      view.state.tr.replaceSelection(slice);
      return false;
    } catch (e) {
      if (!(e instanceof Error) || e.message !== INVALID_CONTENT) throw e;
    }
  }
  view.dispatch(view.state.tr.replaceSelection(repaired).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
  return true;
}

/**
 * 粘贴网页 HTML(不是 ProseMirror 复制的:那种自带准确的开口深度)时,ProseMirror 把切片尽量打开(Slice.maxOpen),首块的文字并入
 * 光标所在段落 —— 首块是代码块 / 标题 / 列表 / 引用 / 表格时块就没了(代码块成了段落正文,`*` 被转义、缩进成 `&#x20;`)。
 * 光标在非空段落里且首块不是段落 → 首块不打开,按块插入(段尾 → 段后;段中 → 拆段后插入);末块不是段落时同样不打开(不把其后
 * 的文字并入代码块 / 标题)。首块是段落或纯文本 / 行内内容照旧并入当前段;空段里照旧由切片替换空段(handlePaste;不归自己 → false)。
 */
export function pasteBlocksAsBlocks(view: EditorView, event: ClipboardEvent, slice: Slice): boolean {
  const html = event.clipboardData?.getData('text/html') ?? '';  if (!view.editable || html === '' || html.includes('data-pm-slice')) return false;
  const paragraph = view.state.schema.nodes.paragraph;
  const { $from } = view.state.selection;
  const first = slice.content.firstChild;
  const last = slice.content.lastChild;
  if (!first || slice.openStart === 0 || first.type === paragraph) return false;
  if ($from.parent.type !== paragraph || $from.parent.content.size === 0) return false;
  // 列表粘进列表项照旧(首项并入当前项、其余成同级项):不打开则成了当前项的子列表
  if ($from.depth > 1 && first.firstChild?.type === $from.node(-1).type) return false;
  const closed = new Slice(slice.content, 0, last!.type === paragraph ? slice.openEnd : 0);
  const repaired = repairOpenSlice(completeHeaderOnlyTables(closed)) ?? closed;
  view.dispatch(view.state.tr.replaceSelection(repaired).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
  return true;
}

/**
 * 粘贴网页 HTML(transformPastedHTML):`<pre>` 代码文本末尾的单个换行去掉 —— 浏览器渲染 pre 时末尾换行不成空行,网页复制来的代码常以
 * 换行结尾,原样解析则代码块多一行空行。ProseMirror 复制的(data-pm-slice:代码块末尾换行是真实的空行)与没有这样的 pre → 原样。
 */
export function trimPreTrailingNewline(html: string): string {
  if (!/<pre[\s>]/i.test(html) || html.includes('data-pm-slice')) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  let changed = false;
  for (const pre of Array.from(template.content.querySelectorAll('pre'))) {
    let last: Node | null = pre.lastChild;
    while (last?.lastChild) last = last.lastChild;
    if (last?.nodeType !== Node.TEXT_NODE) continue;
    const text = last as Text;
    const data = text.data.replace(/\r?\n$/, '');
    if (data === text.data) continue;
    text.data = data;
    changed = true;
  }
  return changed ? template.innerHTML : html;
}

/** 合并格最多展开到这么多行 / 列(网页里 rowspan="9999" 之类不按字面铺满)。 */
const MAX_SPAN = 1000;

function spanOf(cell: Element, attr: 'rowspan' | 'colspan', rowsLeftInGroup = 1): number {
  const n = Number.parseInt(cell.getAttribute(attr) ?? '1', 10);
  // rowspan="0":伸到所在行组(thead / tbody / tfoot)末尾(HTML 表格模型)
  if (attr === 'rowspan' && n === 0) return Math.min(rowsLeftInGroup, MAX_SPAN);
  return Number.isFinite(n) && n > 1 ? Math.min(n, MAX_SPAN) : 1;
}

/**
 * 粘贴网页 HTML(transformPastedHTML)里的表格整理成 GFM 表格能表示的样子:
 * - 合并格(rowspan / colspan)展开成网格:被占住的位置补空格子(GFM 没有合并格;此前下面行的格子左移到错误的列,数据错位)。
 *   rowspan 不跨行组(thead / tbody / tfoot,HTML 表格模型),`rowspan="0"` 伸到行组末尾;
 * - 只有表头格的表格(只复制了表头行)补一行同列数的空数据行(此前解析成空段落,什么都没粘进去)。`inCell`(粘到表格格子里:
 *   粘贴从所在格起覆盖)时不补 —— 补出的空行会把下一行清空。
 * ProseMirror 复制的(data-pm-slice)与没有表格 → 原样。
 */
export function normalizePastedTables(html: string, inCell = false): string {
  if (!/<table[\s>]/i.test(html) || html.includes('data-pm-slice')) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  const doc = template.ownerDocument;
  let changed = false;
  for (const table of Array.from(template.content.querySelectorAll('table'))) {
    // 表题(<caption>,维基百科表格常见)GFM 表示不了:挪到表前成一段。留在表里时整张表解析不出来,什么都没粘上
    for (const caption of Array.from(table.children).filter((c) => c.tagName === 'CAPTION')) {
      const p = doc.createElement('p');
      while (caption.firstChild) p.append(caption.firstChild); // 逐个搬(不展开成实参:十几万个子节点会栈溢出)
      caption.remove();
      // 嵌套在格子里的表:表题不挪进外层格子(那里多一段会被拆成多一格、外层表列错位),同粘到格子里时丢掉
      if (!inCell && !table.parentElement?.closest('td,th')) table.before(p);
      changed = true;
    }
    const rows = Array.from(table.querySelectorAll('tr')).filter((tr) => tr.closest('table') === table);
    let width = 0;
    // 各行被上方 rowspan 占住、还剩几行的列(换行组时清空)
    let carry: number[] = [];
    let group: Element | null = null;
    rows.forEach((tr, index) => {
      if (tr.parentElement !== group) {
        group = tr.parentElement;
        carry = [];
      }
      let rowsLeft = 0;
      for (let j = index; j < rows.length && rows[j]!.parentElement === group; j += 1) rowsLeft += 1;
      const cells = Array.from(tr.children).filter((c) => c.tagName === 'TD' || c.tagName === 'TH');
      let col = 0;
      const fill = (before: Element): void => {
        while ((carry[col] ?? 0) > 0) {
          carry[col]! -= 1;
          tr.insertBefore(doc.createElement('td'), before);
          changed = true;
          col += 1;
        }
      };
      for (const cell of cells) {
        fill(cell);
        const rs = spanOf(cell, 'rowspan', rowsLeft);
        const cs = spanOf(cell, 'colspan');
        if (cell.hasAttribute('rowspan') || cell.hasAttribute('colspan')) {
          cell.removeAttribute('rowspan');
          cell.removeAttribute('colspan');
          changed = true;
        }
        for (let i = 0; i < cs; i += 1) {
          if (i > 0) cell.after(doc.createElement(cell.tagName === 'TH' ? 'th' : 'td'));
          if (rs > 1) carry[col + i] = rs - 1;
        }
        col += cs;
      }
      // 行尾:右边还有被占住的列(中间可隔着空位)→ 补到最后一个被占住的列
      while (carry.slice(col).some((n) => n > 0)) {
        if ((carry[col] ?? 0) > 0) carry[col]! -= 1;
        tr.append(doc.createElement('td'));
        changed = true;
        col += 1;
      }
      width = Math.max(width, col);
    });
    // GFM 只有第一行是表头:之后各行的 th(多行全是 th 的键值表、首列是 th 的表)换成 td(保留属性,如对齐)。此前这些行的表头格
    // 放不进数据行,整张表解析不出来,粘贴什么都没发生
    // 第一行有 th 时其中的 td 换成 th(首列是 th 的键值表):混在表头行里的 td 同样把表拆开
    const retag = (tr: Element, from: string, to: string): void => {
      for (const cell of Array.from(tr.children).filter((c) => c.tagName === from)) {
        const next = doc.createElement(to);
        for (const attr of Array.from(cell.attributes)) next.setAttribute(attr.name, attr.value);
        while (cell.firstChild) next.append(cell.firstChild);
        cell.replaceWith(next);
        changed = true;
      }
    };
    if (rows[0] && Array.from(rows[0].children).some((c) => c.tagName === 'TH')) retag(rows[0], 'TD', 'th');
    for (const tr of rows.slice(1)) retag(tr, 'TH', 'td');
    const ownDataCell = Array.from(table.querySelectorAll('td')).some((td) => td.closest('table') === table);
    if (!inCell && rows.length > 0 && width > 0 && !ownDataCell) {
      const tr = doc.createElement('tr');
      for (let i = 0; i < width; i += 1) tr.append(doc.createElement('td'));
      (Array.from(table.children).find((c) => c.tagName === 'TBODY') ?? table).append(tr);
      changed = true;
    }
  }
  return changed ? template.innerHTML : html;
}

/** 纯文本按 Markdown 解析成切片(同剪贴板插件粘贴纯文本:解析 → DOM → parseSlice);解析不了 → null。 */
function markdownSlice(ctx: Ctx, text: string): Slice | null {
  const doc = ctx.get(parserCtx)(text);
  if (!doc || typeof doc === 'string') return null;
  const schema = ctx.get(schemaCtx);
  const dom = DOMSerializer.fromSchema(schema).serializeFragment(doc.content);
  return DOMParser.fromSchema(schema).parseSlice(dom);
}

/** 粘贴的是代码编辑器复制的内容 → 按纯文本解析成 Markdown 插入(handlePaste;不归自己 → false)。 */
export function pasteEditorCopyAsMarkdown(ctx: Ctx, view: EditorView, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data || !view.editable || data.getData(EDITOR_CLIPBOARD_MIME) === '') return false;
  if (view.state.selection.$from.node().type.spec.code) return false; // 代码块里:交给默认粘贴(纯文本)
  const text = data.getData('text/plain');
  if (text === '') return false;
  const slice = markdownSlice(ctx, text);
  return slice !== null && dispatchSlice(view, slice);
}

/**
 * 从编辑视图外拖来的纯文字(代码编辑器 / 其它应用:不是本视图的拖动、没有 text/html)按 Markdown 解析,与粘贴纯文本一致(剪贴板插件
 * 无 HTML 时按 Markdown 解析;此前拖入按字面插入,保存成 `\*\*bold\*\*`)。只换 ProseMirror 默认 drop 解析出的切片
 *(clipboardTextParser),落点 / 选区 / 撤销仍走默认;本视图里的拖动用 view.dragging 的切片(移动语义不变),代码块里的落点
 * ProseMirror 在调用 clipboardTextParser 前就按纯文本插入。clipboardTextParser 粘贴时也会调用 —— 只在这次 drop 里生效。
 * 与粘贴一致:单段无格式文字继承落点格式(拖进粗体 / 链接中间不把原格式切开);落点在表格单元格里压成一行(同格内粘贴)。
 */
export const dropTextAsMarkdown = $prose((ctx) => {
  let externalTextDrop = false;
  return new Plugin({
    key: new PluginKey('continuoDropTextAsMarkdown'),
    props: {
      handleDOMEvents: {
        drop: (view, event) => {
          const data = event.dataTransfer;
          // 只带 text/uri-list(ProseMirror 用它代替缺失的 text/plain)不算:照字面插入,同粘贴
          externalTextDrop =
            !!data && !view.dragging && data.getData('text/html') === '' && data.getData('text/plain') !== '';
          // 默认 drop 同步解析;没走到解析(落点取不到 / 别的插件接管)也不留到之后的粘贴
          if (externalTextDrop) queueMicrotask(() => (externalTextDrop = false));
          return false;
        },
      },
      clipboardTextParser: (text, $context, plain) => {
        // 类型声明要求返回 Slice;ProseMirror 只取真值,null = 不接手(默认按行拆段落)
        if (!externalTextDrop || plain) return null as unknown as Slice;
        externalTextDrop = false;
        const slice = markdownSlice(ctx, text);
        if (!slice) return null as unknown as Slice;
        const schema = ctx.get(schemaCtx);
        // 落点在表格单元格里:同格内粘贴压成一行(默认 drop 的 replaceRange 会把多段拆成多个格、改坏表格)
        const dropped = cellDepth($context) >= 0 ? cellSlice(slice.content, text, schema) : slice;
        // 无格式的单段纯文本继承落点格式(格内 / 格外都是),同粘贴(replaceSelectionWithSlice 的 replaceSelectionWith(node, true));否则原样
        const node = isTextOnlySlice(dropped);
        if (!node) return dropped;
        return new Slice(Fragment.from(schema.nodes.paragraph!.create(null, node.mark($context.marks()))), 1, 1);
      },
    },
  });
});

const LANGUAGE_NAME = /^[\w+#.-]{1,64}$/;

function languageToken(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v && LANGUAGE_NAME.test(v) ? v : null;
}

function classLanguage(el: Element | null): string | null {
  if (!el) return null;
  for (const cls of Array.from(el.classList)) {
    const m = /^(?:language|lang)-(.+)$/.exec(cls);
    const lang = m ? languageToken(m[1]) : null;
    if (lang) return lang;
  }
  return null;
}

/** 网页 `<pre>` 代码块的语言(纯函数;取不到 → '')。 */
export function codeBlockLanguageFromDom(pre: HTMLElement): string {
  const code = pre.querySelector(':scope > code');
  return (
    languageToken(pre.dataset.language) ??
    languageToken(pre.getAttribute('data-lang')) ??
    languageToken(code?.getAttribute('data-language')) ??
    languageToken(code?.getAttribute('data-lang')) ??
    classLanguage(code) ??
    classLanguage(pre) ??
    ''
  );
}

/** 图片 parseDOM:title 只取 title 属性(不回落到 alt)。 */
export const imagePasteSchema = imageSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return {
    ...base,
    parseDOM: [
      {
        tag: 'img[src]',
        getAttrs: (dom) => {
          if (!(dom instanceof HTMLElement)) return false;
          return {
            src: dom.getAttribute('src') || '',
            alt: dom.getAttribute('alt') || '',
            title: dom.getAttribute('title') || '',
          };
        },
      },
    ],
  };
});

/**
 * 删除线 parseDOM 补 `<s>` / `<strike>`(第 324 轮 B2):上游只认 `<del>` 与 `text-decoration: line-through`,粘贴网页里的
 * `<s>` / `<strike>` 丢掉删除线(tiptap Strike 三者都认)。
 */
export const strikethroughPasteSchema = strikethroughSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return { ...base, parseDOM: [...(base.parseDOM ?? []), { tag: 's' }, { tag: 'strike' }] };
});

/**
 * li 开头(前面只有空白)的勾选框;没有 → null。松散列表(项间有空行)GitHub 把勾选框包在 `<p>` 里,也有包在 `<label>` 里的:
 * 往里看一层(此前只看 li 的直接子节点,这两种写法勾选状态全丢)。
 */
function leadingCheckbox(el: HTMLElement, depth = 0): HTMLInputElement | null {
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3 && !child.textContent?.trim()) continue;
    if (child instanceof HTMLInputElement) return child.type === 'checkbox' ? child : null;
    if (depth === 0 && (child.nodeName === 'P' || child.nodeName === 'LABEL')) return leadingCheckbox(child as HTMLElement, 1);
    return null;
  }
  return null;
}

/**
 * 任务项 parseDOM 补 GitHub 渲染的任务列表(第 324 轮 B3):`<li class="task-list-item"><input type="checkbox" checked> done</li>`
 * —— 上游只认自己的 `li[data-item-type="task"]`,勾选状态丢失(turndown-plugin-gfm / Typora 得 `- [x]`)。li 开头是勾选框 →
 * 任务项,`checked` 属性决定勾选;勾选框本身没有对应节点,不进内容。
 */
export const taskListItemPasteSchema = extendListItemSchemaForTask.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return {
    ...base,
    parseDOM: [
      {
        tag: 'li',
        getAttrs: (dom) => {
          const box = dom instanceof HTMLElement && !dom.dataset.itemType ? leadingCheckbox(dom) : null;
          if (!box) return false;
          return {
            label: dom.dataset.label,
            listType: dom.dataset.listType,
            spread: dom.dataset.spread === 'true',
            checked: box.hasAttribute('checked'),
          };
        },
      },
      ...(base.parseDOM ?? []),
    ],
  };
});

/** 网页 / 剪贴板 HTML 单元格的对齐:style 的 text-align 或 align 属性;都没有 → null(写成 `---`,不是显式左对齐 `:-`)。 */
export function cellAlignmentFromDom(dom: HTMLElement): string | null {
  const value = (dom.style.textAlign || dom.getAttribute('align') || '').toLowerCase();
  return value === 'left' || value === 'center' || value === 'right' ? value : null;
}

type CellSpec = ReturnType<ReturnType<Parameters<typeof tableCellSchema.extendSchema>[0]>>;

/**
 * 单元格 parseDOM / toDOM 的对齐(第七十二轮审计 B10):上游(preset-gfm 的 tableNodes 配置)解析 HTML 时没有对齐就记成 left、
 * 渲染时无对齐也写 `text-align: left` —— 粘贴网页表格(及从编辑器自身复制的表格)每列都保存成 `:-`。改为没有对齐 → null,
 * 无对齐的格不写 text-align(显示同样是左对齐)。
 */
function withCellAlignment(base: CellSpec): CellSpec {
  return {
    ...base,
    // 新建 / 补出的格(prosemirror-tables 的 fixTables 补格、插入表格、替换时重建的格)默认无对齐(上游默认 left,写成 `:--`;
    // 第九十一轮审计 B)
    attrs: { ...base.attrs, alignment: { ...base.attrs?.alignment, default: null } },
    parseDOM: base.parseDOM?.map((rule) => ({
      ...rule,
      getAttrs: (dom: HTMLElement | string) => {
        const attrs = typeof rule.getAttrs === 'function' ? rule.getAttrs(dom as HTMLElement) : rule.attrs;
        if (attrs === false || typeof dom === 'string') return attrs ?? null;
        return { ...(attrs ?? {}), alignment: cellAlignmentFromDom(dom) };
      },
    })),
    toDOM: (node) => {
      const out = base.toDOM!(node) as [string, Record<string, string>, 0];
      if (node.attrs.alignment == null && out[1]?.style) {
        const style = out[1].style.replace(/text-align:\s*left;?/, '').trim();
        const attrs = { ...out[1] };
        if (style) attrs.style = style;
        else delete attrs.style;
        return [out[0], attrs, 0];
      }
      return out;
    },
  };
}

export const tableCellAlignmentSchema = tableCellSchema.extendSchema((prev) => (ctx) => withCellAlignment(prev(ctx)));
export const tableHeaderAlignmentSchema = tableHeaderSchema.extendSchema((prev) => (ctx) => withCellAlignment(prev(ctx)));
