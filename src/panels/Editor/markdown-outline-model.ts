// Markdown 标题符号的类型、按需加载与缓存(转到符号 ⇧⌘O / Quick Open `@` 与侧栏「大纲」共用一份)。
// 解析器(markdown-symbols,含 lezer)动态 import:Quick Open 与侧栏都在启动路径上,不把解析器拖进启动包。
// 结果按源码文本缓存(最近几份):同一文本在大纲与选择器之间、在切回 tab 时不重复解析。
// BDD: src/__tests__/markdown-outline/

import { useEditorStore } from '@/stores/editor.store';

export interface MarkdownSymbol {
  /** VSCode 同:`## 标题`。 */
  readonly name: string;
  /** 标题纯文本(过滤 / 排序 / 读屏用)。 */
  readonly text: string;
  /** 1–6。 */
  readonly level: number;
  /** 标题起始的源码行(1 起;setext 为文字首行)。 */
  readonly line: number;
  /** 节的最后一行(1 起,含)。 */
  readonly endLine: number;
  /** 在全文标题中的序号(文档顺序,0 起;编辑 / 预览视图按它找对应的标题节点)。 */
  readonly ordinal: number;
  readonly children: readonly MarkdownSymbol[];
}

export interface MarkdownOutline {
  /** 顶层符号(树)。 */
  readonly roots: readonly MarkdownSymbol[];
  /** 全部符号,文档顺序(flat[i].ordinal === i)。 */
  readonly flat: readonly MarkdownSymbol[];
}

export const EMPTY_OUTLINE: MarkdownOutline = { roots: [], flat: [] };

/**
 * 源码行 line 所在的节 = 不晚于该行的最后一个标题(它也是包含该行的最深的节);在第一个标题之前 → -1。
 */
export function symbolOrdinalAtLine(outline: MarkdownOutline, line: number): number {
  const { flat } = outline;
  let lo = 0;
  let hi = flat.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (flat[mid]!.line <= line) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

type Parser = typeof import('./markdown-symbols');

let parserModule: Promise<Parser> | null = null;

function loadParser(): Promise<Parser> {
  parserModule ??= import('./markdown-symbols').catch((err: unknown) => {
    parserModule = null; // 失败不缓存,下次再试
    throw err;
  });
  return parserModule;
}

/** 缓存的份数(大纲 + 选择器 + 切回的 tab)。 */
const CACHE_SIZE = 4;
/** 文本 → 结果与所属文档(同一文档只留最新一版:编辑中的旧版本整篇文本不堆在这里)。 */
const cache = new Map<string, { readonly outline: MarkdownOutline; readonly documentKey: string | undefined }>();

let watchingTabs = false;

/**
 * 带文档身份(路径)的条目:该文档已不在任何 tab(关活动 / 后台关 / 关闭其他 / 别组关,大纲展开或收起都一样)→ 连同整篇文本与
 * 符号丢掉;还开着的留着(切回不重解析)。
 */
function watchClosedDocuments(): void {
  if (watchingTabs) return;
  watchingTabs = true;
  useEditorStore.subscribe((s, prev) => {
    if (s.tabs === prev.tabs) return;
    for (const [text, entry] of cache) {
      if (entry.documentKey !== undefined && !s.tabs.some((t) => t.filePath === entry.documentKey)) cache.delete(text);
    }
  });
}

/** 已解析过的同一文本 → 结果;否则 undefined(调用方据此决定是否显示「加载中」或沿用旧结果)。 */
export function cachedMarkdownOutline(source: string): MarkdownOutline | undefined {
  const hit = cache.get(source);
  if (hit !== undefined) {
    cache.delete(source);
    cache.set(source, hit);
  }
  return hit?.outline;
}

/**
 * 源码文本的标题符号(首次调用加载解析器)。documentKey = 文档身份(路径):给出时按该文档增量重解析并保留语法树
 * (直到 releaseMarkdownOutlineParse / 换文档 / 空闲),见 markdown-symbols。
 */
export async function markdownOutlineOf(source: string, documentKey?: string): Promise<MarkdownOutline> {
  const hit = cachedMarkdownOutline(source);
  if (hit !== undefined) return hit;
  const parser = await loadParser();
  const outline = parser.parseMarkdownSymbols(source, documentKey);
  if (documentKey !== undefined) {
    forgetMarkdownOutline(documentKey);
    watchClosedDocuments();
  }
  cache.set(source, { outline, documentKey });
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return outline;
}

/** 丢掉该文档的缓存结果。 */
function forgetMarkdownOutline(documentKey: string): void {
  for (const [text, entry] of cache) if (entry.documentKey === documentKey) cache.delete(text);
}

/** 放下为该文档保留的语法树(大纲收起 / 卸载 / 离开该文档;解析器未加载过则无事可做)。 */
export async function releaseMarkdownOutlineParse(documentKey: string): Promise<void> {
  const parser = await parserModule?.catch(() => null);
  parser?.releaseMarkdownParse(documentKey);
}
