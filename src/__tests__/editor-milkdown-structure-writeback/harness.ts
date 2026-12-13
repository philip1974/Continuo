// 真实 Crepe(jsdom)夹具:与 MilkdownEditor 相同的序列化配置(风格 + 原样写回 + 公式 + 写作按键 + 粘贴),按键 / 输入 / 粘贴
// 走编辑器自己的处理器(handleKeyDown / handleTextInput / paste 事件),不经系统剪贴板。
import { Crepe } from '@milkdown/crepe';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { configureMarkdownStyle } from '../../panels/Editor/milkdown-markdown-style';
import { configureMarkdownMath } from '../../panels/Editor/milkdown-math';
import { configureSourceBlocks, type MarkdownSourceBlocks } from '../../panels/Editor/milkdown-source-blocks';
import { markdownWritingKeys } from '../../panels/Editor/milkdown-writing-keys';
import { installMarkInputRules } from '../../panels/Editor/milkdown-mark-input-rules';
import {
  imagePasteSchema,
  pasteHistoryBoundary,
  tableCellAlignmentSchema,
  tableHeaderAlignmentSchema,
} from '../../panels/Editor/milkdown-paste';

// jsdom 没有 Range 的几何接口:代码块里的 CodeMirror 量尺寸时要用
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

export interface Opened {
  readonly crepe: Crepe;
  readonly view: EditorView;
  readonly blocks: MarkdownSourceBlocks;
  /** 编辑器自己的解析器(同一 remark 插件链)。 */
  parse(markdown: string): PmNode;
}

const editors: Crepe[] = [];

export async function open(markdown: string): Promise<Opened> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.ImageBlock]: false } });
  configureMarkdownStyle(crepe, markdown);
  const blocks = configureSourceBlocks(crepe, markdown);
  configureMarkdownMath(crepe);
  crepe.editor.use(markdownWritingKeys);
  installMarkInputRules(crepe.editor);
  crepe.editor.use(pasteHistoryBoundary);
  crepe.editor.use(imagePasteSchema);
  crepe.editor.use(tableCellAlignmentSchema);
  crepe.editor.use(tableHeaderAlignmentSchema);
  editors.push(crepe);
  await crepe.create();
  const view = crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');
  const parse = (md: string): PmNode => crepe.editor.ctx.get<(m: string) => PmNode, 'parser'>('parser')(md);
  return { crepe, view, blocks, parse };
}

/** 销毁全部编辑器(afterEach;模糊测试每轮收尾,免得 jsdom 里累积)。 */
export async function closeAll(): Promise<void> {
  // 粘贴排在微任务里的收尾(milkdown-paste 断开撤销)先跑完,再销毁
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const crepe of editors.splice(0)) {
    try {
      await crepe.destroy();
    } catch {
      // 已销毁
    }
  }
  document.body.innerHTML = '';
}

/** 按键交给编辑器的 handleKeyDown;没被处理的 Backspace 按浏览器默认删一个字 / 删选区。 */
export function key(view: EditorView, k: string, mods: { shift?: boolean; mod?: boolean; alt?: boolean } = {}): void {
  const ev = new KeyboardEvent('keydown', {
    key: k,
    shiftKey: !!mods.shift,
    ctrlKey: !!mods.mod,
    altKey: !!mods.alt,
    bubbles: true,
    cancelable: true,
  });
  let handled = false;
  view.someProp('handleKeyDown', (f) => {
    if (f(view, ev)) handled = true;
    return handled || undefined;
  });
  if (!handled && k === 'Backspace') {
    const { from, to, empty } = view.state.selection;
    if (!empty) view.dispatch(view.state.tr.deleteSelection());
    else if (from > 0) view.dispatch(view.state.tr.delete(from - 1, to));
  }
}

/** 逐字输入(先给 handleTextInput,即输入规则)。 */
export function typeText(view: EditorView, text: string): void {
  for (const ch of text) {
    const { from, to } = view.state.selection;
    let handled = false;
    view.someProp('handleTextInput', (f) => {
      if (f(view, from, to, ch, () => view.state.tr.insertText(ch, from, to))) handled = true;
      return handled || undefined;
    });
    if (!handled) view.dispatch(view.state.tr.insertText(ch, from, to));
  }
}

export function setSel(view: EditorView, from: number, to = from): void {
  const doc = view.state.doc;
  view.dispatch(view.state.tr.setSelection(TextSelection.between(doc.resolve(from), doc.resolve(to))));
}

/** 文档里第一处 `needle` 的起点(`after`:终点)。 */
export function posOf(view: EditorView, needle: string, after = false): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos >= 0 || !node.isText) return;
    const i = node.text!.indexOf(needle);
    if (i >= 0) pos = p + i + (after ? needle.length : 0);
  });
  if (pos < 0) throw new Error(`找不到 ${needle}`);
  return pos;
}

/** 构造 paste 事件派发到编辑区(走 ProseMirror / Milkdown / Continuo 的粘贴处理)。 */
export function paste(view: EditorView, data: { html?: string; text?: string }): void {
  const store: Record<string, string> = {};
  if (data.html !== undefined) store['text/html'] = data.html;
  if (data.text !== undefined) store['text/plain'] = data.text;
  const dt = {
    types: Object.keys(store),
    files: [] as File[],
    items: [] as unknown[],
    getData: (t: string) => store[t] ?? '',
    setData: () => undefined,
    clearData: () => undefined,
  };
  const g = globalThis as unknown as { ClipboardEvent?: typeof Event };
  if (!g.ClipboardEvent) g.ClipboardEvent = class ClipboardEvent extends Event {};
  const ev = new g.ClipboardEvent('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'clipboardData', { value: dt });
  view.dom.focus(); // 真实粘贴时编辑区有焦点(无焦点的粘贴不作用于文档,见 editor-clipboard)
  view.dom.dispatchEvent(ev);
}

/** 应用内剪切当前选区:返回剪贴内容(HTML + 纯文本,不经系统剪贴板)。 */
export function cut(view: EditorView): { html: string; text: string } {
  const slice = view.state.selection.content();
  const r = (view as unknown as { serializeForClipboard(s: typeof slice): { dom: HTMLElement; text: string } }).serializeForClipboard(slice);
  view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'));
  return { html: r.dom.innerHTML, text: r.text };
}
