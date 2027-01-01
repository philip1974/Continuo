// Markdown 源码模式的链接路径 / 标题补全(VSCode markdown.suggest.paths,vscode-markdown-languageservice MdPathCompletionProvider)。
// 上下文判定、插入文字的转义 Ported from microsoft/vscode-markdown-languageservice (MIT, © Microsoft Corporation; see
// LICENSE-3RD-PARTY.md):src/languageFeatures/pathCompletions.ts(#linkStartPattern / #definitionPattern / #getAnchorContext /
// #getPathInsertText / #refLooksLikeUrl)与 src/util/mdLinks.ts(escapeForAngleBracketLink / hasBalancedParens)。
// - 触发:`[文字](…`、`![alt](…`(含 `<…` 尖括号路径)与引用定义 `[id]: …` 的目标里;VSCode 的 Markdown 关了自动建议
//  (`[markdown]` editor.quickSuggestions = off),只在键入触发字符 `.` `/` `#`(语言服务器 triggerCharacters)或 ⌃Space 时弹出,
//   列表开着时继续键入照常过滤;列表开着时用输入法组字,组字结束后列表若没了(仍在链接目标里)重新请求(VSCode SuggestModel
//   #onCompositionEnd 继续当前会话)。看起来像 URL(`http:` 一类)不给。
// - 内容:空目标 → 本文档的标题(`#slug`)+ 本文档所在目录的文件 / 文件夹;`#…` → 本文档的标题;`##…` → 工作区所有 Markdown 的标题
//  (VSCode markdown.suggest.paths.includeWorkspaceHeaderCompletions 默认 onDoubleHash;插入「相对路径#slug」);`路径#…` → 该文档的标题
//  (路径按链接规则解析,省略的 `.md` 补上);其余 → 已键入的最后一个 `/` 之前那一级目录里的文件 / 文件夹(`/` 开头 = 工作区文件夹)。
//   图片链接只给路径,不给标题。选中文件夹插入 `名称/` 并继续补全下一级(VSCode editor.action.triggerSuggest)。
// - 文件列表 = Quick Open 同一扫描(工作区扫描排除表 + search.useIgnoreFiles);工作区外的目录(工作区外的文档、`../` 出了工作区、
//   没打开文件夹)直接读该目录(VSCode readDirectory;同一排除表);标题 = 大纲同一套规则与 slug。
// - 插入:`%` → `%25`;尖括号路径只转义 `<` `>`;否则括号不配对时加反斜杠、空格 → `%20`(VSCode 同;不像拖放那样包尖括号)。
// - 设置 markdown.suggest.paths.enabled(默认开)。编辑 / 预览模式不做(Milkdown)。引用式链接 `[文字][…]` 与 HTML 属性的补全不做。
// BDD: src/__tests__/markdown-path-completion/

import { type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import {
  completionStatus,
  insertCompletionText,
  pickedCompletion,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { getStoredSettingValue } from '@/plugins/settings/values-store';
import { MARKDOWN_SUGGEST_PATHS_ENABLED } from '@/plugins/settings/core-setting-specs';
import { dirname, isMacRuntime, isSameOrInsidePath, nfcOnMac, pathEquals, splitPathSegments } from '@/lib/path-cross';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import { type MarkdownHeading } from './markdown-fragment';
import { resolveLink, tryAppendMarkdownFileExtension, workspaceFolderForDocument } from './link-resolve';
import { relativeLinkPath } from './editor-media-drop';
import { isMarkdownPath } from './editor-path-utils';
import { markdownHeadingsWithinBudget, markdownWorkspaceIndex, type MarkdownDocumentFacts } from './markdown-workspace-index';
import { coApi } from '@/lib/co-api';
import { WORKSPACE_SCAN_EXCLUDE } from '../../../electron/shared/fs-limits';

// ── 上下文(VSCode #getPathCompletionContext)────────────────────────────────────────────────────────────────

export type PathCompletionKind = 'link' | 'definition';

export interface PathCompletionContext {
  readonly kind: PathCompletionKind;
  /** 目标里光标前的文字(`[t](xy#z|abc)` → `xy#z`;尖括号路径不含 `<`)。 */
  readonly linkPrefix: string;
  /** 目标里光标后的文字(`abc`)。 */
  readonly linkSuffix: string;
  /** `路径#片段` 形式:# 前的路径与 # 后已键入的部分。 */
  readonly anchorInfo?: { readonly beforeAnchor: string; readonly anchorPrefix: string };
  readonly isAngleBracketPath: boolean;
  readonly isImageLink: boolean;
}

/** `[...](...|`:链接文字(非方括号 / 转义 / 配对的方括号)+ 目标开头(尖括号路径或无空白括号的串),须到光标为止。 */
const LINK_START = /\[(?:[^[\]\\]|\\.|\[[^[\]]*\])*\]\(\s*(<[^>)]*|[^\s()]*)$/;
/** `[id]: |`(脚注 `[^x]:` 除外)。 */
const DEFINITION = /^\s*\[(?!\^)(?:\\\]|\\\[|[^\][\n])+]:\s*([^\s]*)$/m;

function refLooksLikeUrl(prefix: string): boolean {
  return /^\s*[\w\d-]+:/.test(prefix);
}

function anchorContext(prefix: string): PathCompletionContext['anchorInfo'] {
  const m = /^([^#]*)#([^#]*)$/.exec(prefix);
  return m ? { beforeAnchor: m[1]!, anchorPrefix: m[2]! } : undefined;
}

/** 光标所在行:光标前 / 后的文字 → 补全上下文(不在链接目标里 → undefined)。 */
export function pathCompletionContextAt(linePrefix: string, lineSuffix: string): PathCompletionContext | undefined {
  const link = LINK_START.exec(linePrefix);
  if (link) {
    const angle = link[1]!.startsWith('<');
    const prefix = link[1]!.slice(angle ? 1 : 0);
    if (refLooksLikeUrl(prefix)) return undefined;
    const isImageLink = linePrefix.charAt(link.index - 1) === '!';
    const suffix = /^[^)\s][^)\s>]*/.exec(lineSuffix)?.[0] ?? '';
    return { kind: 'link', linkPrefix: prefix, linkSuffix: suffix, anchorInfo: anchorContext(prefix), isAngleBracketPath: angle, isImageLink };
  }
  const def = DEFINITION.exec(linePrefix);
  if (def) {
    const angle = def[1]!.startsWith('<');
    const prefix = def[1]!.slice(angle ? 1 : 0);
    if (refLooksLikeUrl(prefix)) return undefined;
    const suffix = /^[^\s]*/.exec(lineSuffix)?.[0] ?? '';
    return { kind: 'definition', linkPrefix: prefix, linkSuffix: suffix, anchorInfo: anchorContext(prefix), isAngleBracketPath: angle, isImageLink: false };
  }
  return undefined;
}

/** 括号是否配对(未转义的 `(` `)`)。 */
function hasBalancedParens(text: string): boolean {
  if (!/[()]/.test(text)) return true;
  let previous = '';
  let nesting = 0;
  for (const ch of text) {
    if (ch === '(' && previous !== '\\') nesting++;
    else if (ch === ')' && previous !== '\\') nesting--;
    if (nesting < 0) return false;
    previous = ch;
  }
  return nesting === 0;
}

/** 插入到链接目标里的文字(VSCode #getPathInsertText)。 */
export function pathInsertText(ctx: Pick<PathCompletionContext, 'isAngleBracketPath'>, name: string): string {
  let out = name.replaceAll('%', '%25');
  if (ctx.isAngleBracketPath) return out.replace(/([<>])/g, '\\$1');
  if (!hasBalancedParens(out)) out = out.replace(/([()])/g, '\\$1');
  return out.replaceAll(' ', '%20');
}

// ── 目录内容(由工作区文件列表推出)──────────────────────────────────────────────────────────────────────

export interface DirectoryEntry {
  readonly name: string;
  readonly isDirectory: boolean;
}

/** dir 下一级的文件与文件夹(文件夹 = 有文件在其下的子目录;按文件夹在前、名称排序)。 */
export function directoryEntries(files: readonly QuickOpenFile[], dir: string): DirectoryEntry[] {
  const dirs = new Set<string>();
  const out: DirectoryEntry[] = [];
  // macOS 上两侧都按 NFC 比:候选名给出 / 插入的是 NFC,磁盘上 NFD 名的文件夹(mac 上的韩文、带重音的名字)下一级才对得上
  //(此前选中这种文件夹后继续补全是空列表;同 existingFile)。其余平台原样:只差规范化的两个名字是不同文件,插入磁盘原样名
  // macOS 默认文件系统不分大小写:链接里文件夹大小写与磁盘不同(`Notes/` vs `notes/`)照样是那个文件夹(VSCode readDirectory 由文件系统
  // 找到同一目录)—— 按忽略大小写比,候选名取磁盘原样(此前列表为空)
  const nfcDir = nfcOnMac(dir);
  const dirKey = macPathKey(nfcDir);
  for (const f of files) {
    const abs = nfcOnMac(f.absPath);
    const absKey = macPathKey(abs);
    if (!isSameOrInsidePath(dirKey, absKey) || pathEquals(dirKey, absKey)) continue;
    // 目录之后的部分按段取自 abs 本身(两边只差大小写 / 规范化,段数相同;按字符数切会在小写改变长度的字符上切错)
    const segs = pathSegmentsOf(abs).slice(pathSegmentsOf(nfcDir).length);
    if (segs.length === 0) continue;
    const first = nfcOnMac(segs[0]!);
    if (segs.length === 1) out.push({ name: first, isDirectory: false });
    else if (!dirs.has(first)) {
      dirs.add(first);
      out.push({ name: first, isDirectory: true });
    }
  }
  return out.sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1));
}

// ── 补全项 ────────────────────────────────────────────────────────────────────────────────────────────────

export interface PathCompletionSources {
  /** 当前文档的绝对路径。 */
  readonly documentPath: string;
  /** 工作区文件夹(没有 → null:只给本文档的标题)。 */
  readonly root: string | null;
  readonly files: () => Promise<readonly QuickOpenFile[]>;
  readonly facts: (path: string) => Promise<MarkdownDocumentFacts | null>;
  /** 多篇(有界并发)。 */
  readonly factsOf: (paths: readonly string[]) => Promise<ReadonlyMap<string, MarkdownDocumentFacts>>;
  /** 直接读一个目录(工作区外;读不了 → null)。 */
  readonly readDirectory: (dir: string) => Promise<readonly DirectoryEntry[] | null>;
}

/** 文件夹项接受后继续补全下一级(VSCode command: editor.action.triggerSuggest)。 */
function applyAndContinue(text: string) {
  return (view: EditorView, completion: Completion, from: number, to: number): void => {
    view.dispatch({
      ...insertCompletionText(view.state, text, from, to),
      annotations: pickedCompletion.of(completion),
    });
    startCompletion(view);
  };
}

function headingItems(headings: readonly MarkdownHeading[], insertPrefix = '', labelPrefix = ''): Completion[] {
  return headings.map((h) => ({
    label: `${labelPrefix}#${h.slug}`,
    displayLabel: `#${h.slug}`,
    detail: `${'#'.repeat(h.level)} ${h.text}`,
    type: 'text',
    apply: `${insertPrefix}#${h.slug}`,
  }));
}

// `\` 只在 Windows(运行时或 Windows 形态路径)是分隔符:mac / Linux 上它是合法的文件名字符
const pathSegmentsOf = (p: string): string[] => splitPathSegments(p).filter((seg) => seg !== '');

/** macOS(默认不分大小写的文件系统):路径比较键 NFC + 小写;其它平台原样。 */
function macPathKey(path: string): string {
  return isMacRuntime() ? nfcOnMac(path).toLowerCase() : path;
}

function existingFile(files: readonly QuickOpenFile[], path: string): string | null {
  const key = macPathKey(path);
  const hit = files.find((f) => pathEquals(macPathKey(f.absPath), key));
  return hit ? hit.absPath : null;
}

/**
 * pos 处的补全(纯逻辑:文档内容 + 来源注入)。不在链接目标里 → null。
 */
export async function markdownPathCompletions(
  text: string,
  pos: number,
  sources: PathCompletionSources,
): Promise<CompletionResult | null> {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  const lineEndRaw = text.indexOf('\n', pos);
  const lineEnd = lineEndRaw < 0 ? text.length : lineEndRaw;
  const ctx = pathCompletionContextAt(text.slice(lineStart, pos), text.slice(pos, lineEnd));
  if (!ctx) return null;
  const { documentPath, root } = sources;
  const prefixStart = pos - ctx.linkPrefix.length;
  const folder = workspaceFolderForDocument(documentPath, root === null ? [] : [root]);

  if (ctx.isImageLink) {
    if (ctx.anchorInfo || ctx.linkPrefix.startsWith('#')) return null;
    return pathItems(ctx, pos, sources, folder);
  }

  // `##…`:工作区所有 Markdown 的标题(onDoubleHash)
  if (ctx.linkPrefix.startsWith('##')) {
    const options: Completion[] = [];
    const docDir = dirname(documentPath);
    const md = root === null ? [] : (await sources.files()).filter((f) => isMarkdownPath(f.absPath));
    const own = markdownHeadingsWithinBudget(text);
    // 逐个 push(不展开成实参):十几万个标题的文档会栈溢出
    for (const o of headingItems(own, '', '#')) options.push({ ...o, boost: 1 });
    const others = md.filter((f) => !pathEquals(f.absPath, documentPath)).map((f) => f.absPath);
    for (const [path, facts] of await sources.factsOf(others)) {
      if (facts.headings.length === 0) continue;
      const rel = pathInsertText(ctx, relativeLinkPath(docDir, path));
      for (const o of headingItems(facts.headings, rel, '#')) options.push({ ...o, detail: `${o.detail} — ${rel}` });
    }
    return { from: prefixStart, to: pos, options, validFor: /^##[^\s()<>]*$/ };
  }

  const anchor = ctx.anchorInfo;
  // 本文档的标题:空目标或 `#…`
  if (ctx.linkPrefix === '' || (anchor && anchor.beforeAnchor === '')) {
    const headings = headingItems(markdownHeadingsWithinBudget(text));
    if (anchor) return { from: prefixStart, to: pos, options: headings, validFor: /^#[^\s#()<>]*$/ };
    const paths = await pathItems(ctx, pos, sources, folder);
    return { from: prefixStart, to: pos, options: [...headings, ...(paths?.options ?? [])], validFor: /^[^\s#/()<>]*$/ };
  }

  // `路径#…`:另一篇 Markdown 的标题
  if (anchor) {
    const target = resolveLink(anchor.beforeAnchor, documentPath, folder);
    if (target?.kind !== 'file') return null;
    const files = root === null ? [] : await sources.files();
    const withMd = tryAppendMarkdownFileExtension(target.absPath);
    const found = existingFile(files, target.absPath) ?? (withMd === null ? null : existingFile(files, withMd));
    if (found === null || !isMarkdownPath(found)) return null;
    const facts = await sources.facts(found);
    if (!facts) return null;
    return { from: pos - anchor.anchorPrefix.length - 1, to: pos, options: headingItems(facts.headings), validFor: /^#[^\s#()<>]*$/ };
  }

  return pathItems(ctx, pos, sources, folder);
}

async function pathItems(
  ctx: PathCompletionContext,
  pos: number,
  sources: PathCompletionSources,
  folder: string | null,
): Promise<CompletionResult | null> {
  const valueBeforeLastSlash = ctx.linkPrefix.slice(0, ctx.linkPrefix.lastIndexOf('/') + 1);
  const parent = resolveLink(valueBeforeLastSlash === '' ? '.' : valueBeforeLastSlash, sources.documentPath, folder);
  if (parent?.kind !== 'file') return null;
  // 工作区内:由工作区文件列表推出;工作区外(文件列表里没有):直接读目录(VSCode readDirectory)
  const entries =
    sources.root !== null && isSameOrInsidePath(macPathKey(sources.root), macPathKey(parent.absPath))
      ? directoryEntries(await sources.files(), parent.absPath)
      : await sources.readDirectory(parent.absPath);
  if (entries === null) return null;
  const options: Completion[] = entries.map((e) => {
    const insert = pathInsertText(ctx, e.name);
    return e.isDirectory
      ? { label: `${e.name}/`, type: 'folder', apply: applyAndContinue(`${insert}/`) }
      : { label: e.name, type: 'file', apply: insert };
  });
  const from = pos - (ctx.linkPrefix.length - valueBeforeLastSlash.length);
  return { from, to: pos, options, validFor: /^[^\s#/()<>]*$/ };
}

// ── 扩展 ─────────────────────────────────────────────────────────────────────────────────────────────────

/** VSCode Markdown 语言服务器的补全触发字符。 */
const TRIGGER_CHARACTERS = './#';

export interface MarkdownPathCompletionOptions {
  /** 编辑器的文档路径(取最新值:标签改名后会变)。 */
  readonly documentPath: () => string;
  /** 是否 Markdown 源码视图。 */
  readonly markdown: boolean;
}

/** 工作区外的目录:fs:list-dir(排除表同工作区扫描),文件夹在前、按名称排序。 */
async function readDirectory(dir: string): Promise<readonly DirectoryEntry[] | null> {
  let r;
  try {
    r = await coApi.fs.listDir(dir, { exclude: WORKSPACE_SCAN_EXCLUDE });
  } catch {
    return null;
  }
  if (!r.ok) return null;
  return r.data
    .map((e) => ({ name: nfcOnMac(e.name), isDirectory: e.isDirectory }))
    .sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1));
}

/**
 * 列表开着时用输入法组字:组字结束后列表没了(组字中途的文字让列表作废,而非触发字符的输入不再请求)且光标仍在链接目标里 →
 * 重新请求(VSCode SuggestModel 组字结束时继续当前会话)。CodeMirror 自己的组字结束重查是非显式的,会被「只认触发字符」拦下。
 */
const continueAfterComposition = ViewPlugin.fromClass(
  class {
    open = false;
    timer: ReturnType<typeof setTimeout> | null = null;
    destroy(): void {
      if (this.timer !== null) clearTimeout(this.timer);
    }
  },
  {
    eventHandlers: {
      compositionstart(_e, view) {
        this.open = completionStatus(view.state) === 'active' && inLinkTarget(view.state);
      },
      compositionend(_e, view) {
        if (!this.open) return;
        this.open = false;
        if (this.timer !== null) clearTimeout(this.timer);
        // 等组字的最后一次改动与 CodeMirror 自己的重查(键入后 activateOnTypingDelay 才发起)落定:还在查 → 稍后再看;列表在 → 不动;
        // 没了 → 仍在链接目标里就重新请求
        let tries = 0;
        const check = (): void => {
          this.timer = null;
          const status = completionStatus(view.state);
          if (status === 'pending' && ++tries < COMPOSITION_SETTLE_TRIES) {
            this.timer = setTimeout(check, COMPOSITION_SETTLE_MS);
            return;
          }
          if (status === null && inLinkTarget(view.state)) startCompletion(view);
        };
        this.timer = setTimeout(check, COMPOSITION_SETTLE_MS);
      },
    },
  },
);
const COMPOSITION_SETTLE_MS = 60;
const COMPOSITION_SETTLE_TRIES = 10;

function inLinkTarget(state: EditorState): boolean {
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  return pathCompletionContextAt(line.text.slice(0, pos - line.from), '') !== undefined;
}

function enabled(): boolean {
  return (getStoredSettingValue(MARKDOWN_SUGGEST_PATHS_ENABLED.id) ?? MARKDOWN_SUGGEST_PATHS_ENABLED.default) !== false;
}

export function markdownPathCompletion(opts: MarkdownPathCompletionOptions): Extension {
  if (!opts.markdown) return [];
  const source = (context: CompletionContext): Promise<CompletionResult | null> | null => {
    if (!enabled()) return null;
    const { state, pos } = context;
    if (!context.explicit && !TRIGGER_CHARACTERS.includes(state.sliceDoc(pos - 1, pos))) return null;
    const documentPath = opts.documentPath();
    if (documentPath === '') return null;
    if (!inLinkTarget(state)) return null;
    const root = useWorkspaceStore.getState().root;
    const index = markdownWorkspaceIndex();
    return markdownPathCompletions(state.doc.toString(), pos, {
      documentPath,
      root,
      files: async () => {
        if (root === null) return [];
        const r = await index.files(root);
        return r.ok ? r.data : [];
      },
      facts: (p) => (root === null ? Promise.resolve(null) : index.facts(root, p)),
      factsOf: (paths) => (root === null ? Promise.resolve(new Map()) : index.factsOf(root, paths)),
      readDirectory,
    }).then((r) => (context.aborted ? null : r));
  };
  return [EditorState.languageData.of(() => [{ autocomplete: source }]), continueAfterComposition];
}
