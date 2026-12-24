// 工作区 Markdown 索引(VSCode vscode-markdown-languageservice MdWorkspaceInfoCache 的极简对应):链接路径补全、⌘P `#` 工作区符号、
// 查找文件引用共用。
// - 文件列表:Quick Open 同一扫描(walk-files:工作区扫描排除表 + search.useIgnoreFiles),按需扫一次后缓存;
// - 每篇 Markdown 的标题与链接:按需读取并解析(一次解析得到两者),缓存到文件变化为止;已打开的标签用编辑器里的内容
//  (含未保存修改,不缓存 —— VSCode 同:打开的文档以内存内容为准);
// - 失效:缓存建立时为工作区根申请一个 watcher(main 按路径引用计数,与资源管理器 / 外部同步共用同一个),fs:dir-changed 到达 →
//   命中的文件(或整个目录:平台没给文件名时)的解析结果作废;有新建 / 删除 / 改名(非 changeOnly)→ 文件列表作废;
//   watcher 失效(fs:watch-lost)→ 全部作废、下次使用时重新申请。切换 / 关闭工作区 → 当即全部丢弃、释放旧根的 watcher(订阅工作区
//   根的变化;不等下次使用);之后迟到的旧根请求(切换前发起的补全 / 符号读取)不再建缓存、不再申请 watcher。
//   Linux 的根 watcher 不递归:深层目录的变化可能收不到(与外部同步同一限制)。
// - 读盘有界并发(READ_CONCURRENCY);超过 MAX_DOCUMENT_CHARS 的文档不解析(当作没有标题 / 链接)。
// BDD: src/__tests__/markdown-workspace-index/

import { coApi } from '@/lib/co-api';
import { watchEpochOf } from '@/lib/fs-watch-restored';
import { isSameOrInsidePath, joinPath, pathEquals } from '@/lib/path-cross';
import { useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { getStoredSettingValue } from '@/plugins/settings/values-store';
import { SEARCH_USE_IGNORE_FILES } from '@/plugins/settings/core-setting-specs';
import { walkWorkspaceFiles, type ListDirFn, type WalkResult } from '@/plugins/quick-open/walk-files';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';
import { blankFrontmatter, headingsOf, markdownSourceParser, parseMarkdownSource, type MarkdownHeading } from './markdown-fragment';
import { linksOf, type MarkdownLinkRef } from './markdown-document-links';
import { findEditorFileTabByPath } from './editor-tab-lookup';
import { isMarkdownPath } from './editor-path-utils';

export interface MarkdownDocumentFacts {
  readonly headings: readonly MarkdownHeading[];
  readonly links: readonly MarkdownLinkRef[];
}

/** 行内解析的工作量上限:各块「触发点个数 × 片段估计数」之和(每对 1–9 纳秒 → 约 1 秒量级)。 */
export const MAX_INLINE_WORK = 2e8;
/** 各块「`<` 个数 × 块长」之和的上限(每对约 0.2 纳秒 → 最坏约 0.4 秒)。 */
export const MAX_INLINE_SCAN_WORK = 2e9;

// 只做块级解析的同一解析器(去掉全部行内解析,线性):用来量每个块里的触发点
const blockOnlyParser = markdownSourceParser.configure({
  remove: [
    'Escape',
    'Entity',
    'LongEntity',
    'InlineCode',
    'HTMLTag',
    'Emphasis',
    'HardBreak',
    'Link',
    'Image',
    'LinkEnd',
    'Strikethrough',
    'Autolink',
    'Subscript',
    'Superscript',
    'Emoji',
  ],
});
const CONTAINER_BLOCKS = new Set([
  'Document',
  'Blockquote',
  'BulletList',
  'OrderedList',
  'ListItem',
  'FootnoteDefinition',
  'Table',
  'TableHeader',
  'TableRow',
]);
const NO_INLINE_BLOCKS = new Set(['FencedCode', 'CodeBlock', 'HTMLBlock', 'CommentBlock', 'ProcessingInstructionBlock', 'MathBlock']);
// 行内解析里会回扫本块此前全部片段的点:链接收尾 `]`、强调 / 删除线定界符串(`*`、`_`、`~` 各自成串)、裸网址 `www.` `://`,
// 以及 `<`(HTML 标签 / 注释 / 处理指令:另外逐个向后扫到块尾)。
// 被回扫的「片段」不只是触发点:行内代码、实体、转义 / 硬换行、emoji、上下标、公式、链接 / 图片起点、邮箱自动链接也各占一个 —— 第二组
// 里数的是这些的起始字符(只多估、不少估)。
const INLINE_PIECE = /([\]<]|\*+|_+|~+|www\.|:\/\/)|[`&\\:^$[!@]| {2}\n/g;

/**
 * lezer 的行内解析在一个块(段落 / 标题 / 表格单元)里不是线性的:每完成一个链接、每遇到一个只能收尾的强调定界符,都回扫
 * 本块此前的全部片段(`[a]` 逐行 160KB ≈ 4.6 秒;`a* ` 320KB ≈ 61 秒;9999 个 `]` 之间填满行内代码的 2MB ≈ 25 秒),
 * `<?`、`<!X` 则逐个向后扫到块尾(个数 × 块长)。索引在界面线程 —— 工作区里一个这样的文件就拖住 ⌘P `#`、链接补全、
 * 查找引用。全文够多时先做一遍只含块级的解析,按块估工作量(触发点个数 × 片段数;`<` 个数 × 块长),任一项总和超限的
 * 文档当它没有标题与链接。代码块 / HTML 块 / frontmatter 里的不计;分散在很多段落 / 列表项 / 单元格里的不受影响。
 */
function inlineWorkExceeds(source: string): boolean {
  const measure = (text: string): { pairs: number; scan: number } => {
    let triggers = 0;
    let pieces = 0;
    let angles = 0;
    INLINE_PIECE.lastIndex = 0;
    for (let m = INLINE_PIECE.exec(text); m !== null; m = INLINE_PIECE.exec(text)) {
      pieces += 1;
      if (m[1] !== undefined) triggers += 1;
      if (m[0] === '<') angles += 1;
    }
    // 不经片段回扫的两条超线性路径,折进 scan 预算:
    // - 未闭合的反引号串逐个向后扫到块尾(个数 × 块长;1000 串 × 1.9MB ≈ 3.5 秒)→ 权重 7;
    // - 裸网址收尾修剪:每去掉一个结尾的 `)` / 实体就把整段网址重扫一遍(`http://a.b/` + 2 万个 `)` ≈ 1 秒,平方)→ 权重 20
    const ticks = text.includes('`') ? (text.match(/`+/g)?.length ?? 0) : 0;
    let tails = 0;
    if (text.includes('www.') || text.includes('://')) {
      for (const m of text.matchAll(/(?:www\.|:\/\/)[^\s<]*/g)) tails += m[0].length * (m[0].match(/[);]/g)?.length ?? 0);
    }
    // - 段落里的空格串:lezer 的硬换行规则从每个空格起都扫到串尾(串长²,≈ 3–4ns 一步:2 万个空格 ≈ 1.2 秒、
    //   255 个 × 7000 串 ≈ 1.9 秒;制表符不会)→ 64 个以上的串按 串长² × 15 计
    let spaces = 0;
    if (text.includes(' '.repeat(64))) for (const m of text.matchAll(/ {64,}/g)) spaces += m[0].length ** 2;
    return { pairs: triggers * pieces, scan: (angles + 7 * ticks) * text.length + 20 * tails + 15 * spaces };
  };
  const whole = measure(source);
  if (whole.pairs <= MAX_INLINE_WORK && whole.scan <= MAX_INLINE_SCAN_WORK) return false; // 上界都不超:不必多解析一遍
  // 与 parseMarkdownSource 同样的预处理(等长):单独的 \r 当换行、frontmatter 抹成空白
  const text = blankFrontmatter(source.includes('\r') ? source.replace(/\r(?!\n)/g, '\n') : source);
  let pairs = 0;
  let scan = 0;
  blockOnlyParser.parse(text).iterate({
    enter: (node) => {
      if (CONTAINER_BLOCKS.has(node.name)) return true;
      if (!NO_INLINE_BLOCKS.has(node.name)) {
        const work = measure(text.slice(node.from, node.to));
        pairs += work.pairs;
        scan += work.scan;
      }
      return false;
    },
  });
  return pairs > MAX_INLINE_WORK || scan > MAX_INLINE_SCAN_WORK;
}

/** 一行开头的块标记(引用 `>`、列表 `-` `*` `+` `1.`)最多这么多个、行首缩进最多这么多字符;超出的文档不解析。 */
const MAX_BLOCK_MARKERS = 1000;
const MAX_LINE_INDENT = 1000;

/**
 * 块级嵌套太深:lezer 的块解析按嵌套深度平方变慢,行内工作量估算管不到 —— 一行 `- ` × 2 万(40KB)≈ 2 秒、× 10 万 ≈ 50 秒,
 * `> ` × 90 万 ≈ 2.5 秒,逐行多缩进两格的 1400 层列表 ≈ 4.6 秒。逐行数行首的块标记与缩进(线性)。
 */
function blockNestingExceeds(source: string): boolean {
  let i = 0;
  while (i < source.length) {
    let markers = 0;
    let indent = 0;
    let leading = true;
    for (; i < source.length; i += 1) {
      const ch = source.charCodeAt(i);
      if (ch === 10) break;
      if (ch === 32 || ch === 9) {
        if (leading) indent += 1;
        continue;
      }
      // 只含空白的行不算(到不了这里)
      if (leading && indent > MAX_LINE_INDENT) return true;
      leading = false;
      const next = source.charCodeAt(i + 1);
      const spaceAfter = next === 32 || next === 9 || next === 10 || Number.isNaN(next);
      if (ch === 62 /* > */ || ((ch === 45 || ch === 42 || ch === 43) /* - * + */ && spaceAfter)) {
        if ((markers += 1) > MAX_BLOCK_MARKERS) return true;
        continue;
      }
      if (ch >= 48 && ch <= 57) {
        let j = i;
        while (j < source.length && j - i < 9 && source.charCodeAt(j) >= 48 && source.charCodeAt(j) <= 57) j += 1;
        const dot = source.charCodeAt(j);
        const after = source.charCodeAt(j + 1);
        if ((dot === 46 || dot === 41) && (after === 32 || after === 9 || after === 10 || Number.isNaN(after))) {
          if ((markers += 1) > MAX_BLOCK_MARKERS) return true;
          i = j;
          continue;
        }
      }
      break;
    }
    const eol = source.indexOf('\n', i);
    i = eol === -1 ? source.length : eol + 1;
  }
  return false;
}

/** 本文档的标题(补全用):与索引同口径 —— 太长 / 解析工作量超限的文档当它没有标题(否则键入 `#` 就同步解析数秒)。 */
export function markdownHeadingsWithinBudget(source: string): readonly MarkdownHeading[] {
  if (source.length > MAX_DOCUMENT_CHARS || blockNestingExceeds(source) || inlineWorkExceeds(source)) return [];
  return headingsOf(parseMarkdownSource(source));
}

/** 已解析文档的标题与链接(纯函数;单测与已打开标签直接用)。 */
export function markdownDocumentFacts(source: string): MarkdownDocumentFacts {
  if (source.length > MAX_DOCUMENT_CHARS || blockNestingExceeds(source) || inlineWorkExceeds(source)) return EMPTY_FACTS;
  const parsed = parseMarkdownSource(source);
  return { headings: headingsOf(parsed), links: linksOf(parsed) };
}

/** 超过这么多字符的文档不解析(大文件解析耗时,且几乎不会是笔记)。 */
export const MAX_DOCUMENT_CHARS = 2_000_000;
/** 读盘并发上限。 */
export const READ_CONCURRENCY = 8;
const EMPTY_FACTS: MarkdownDocumentFacts = { headings: [], links: [] };

export interface MarkdownIndexDeps {
  readonly scanFiles: ListDirFn;
  readonly readFile: (path: string) => Promise<FsReadFileResult>;
  readonly watchDir: (path: string) => Promise<{ ok: boolean; data?: unknown }>;
  /** epoch:那次 watchDir 返回的代际(main 丢弃针对已被驱逐实例的迟到 unwatch)。 */
  readonly unwatchDir: (path: string, epoch?: number) => Promise<unknown>;
  readonly onDirChanged: (cb: (dir: string, files?: readonly string[], changeOnly?: boolean) => void) => () => void;
  readonly onWatchLost: (cb: (path: string) => void) => () => void;
  /** 已打开标签的内容(没打开 → undefined)。 */
  readonly openContent: (path: string) => string | undefined;
  readonly useIgnoreFiles: () => boolean;
  /** 当前工作区根(没打开文件夹 → null)。 */
  readonly currentRoot: () => string | null;
  /** 工作区根变化时回调;返回取消订阅。 */
  readonly onRootChange: (cb: (root: string | null) => void) => () => void;
}

export interface MarkdownWorkspaceIndex {
  /** 工作区全部文件(缓存;扫描失败不缓存)。 */
  files(root: string): Promise<WalkResult>;
  /** 工作区里的 Markdown 文件。扫描失败 → 空。 */
  markdownFiles(root: string): Promise<readonly QuickOpenFile[]>;
  /** 一篇文档的标题与链接(读不了 → null)。 */
  facts(root: string, path: string): Promise<MarkdownDocumentFacts | null>;
  /** 多篇文档(有界并发;读不了的略去)。onProgress(已完成, 总数)。 */
  factsOf(
    root: string,
    paths: readonly string[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<Map<string, MarkdownDocumentFacts>>;
  /** 释放 watcher 与全部订阅(单测用)。 */
  dispose(): void;
}

interface RootCache {
  readonly root: string;
  files: Promise<WalkResult> | null;
  filesIgnore: boolean;
  readonly facts: Map<string, Promise<MarkdownDocumentFacts | null>>;
  watching: boolean;
  /** 在途的 watcher 申请;lost = 应答前收到了 watch-lost(这次申请成功也不算数,见 watch)。 */
  pending: { lost: boolean } | null;
  /** 已建成的 watcher 的代际(unwatch 时带回)。 */
  epoch?: number;
  /** watcher 申请失败后,到这个时刻(Date.now)之前不重新申请,期间沿用缓存(见 watch)。 */
  retryAt: number;
  /** 文件列表不完整(扫描时有目录读不出被跳过)→ 只用到这个时刻,之后的使用重扫;0 = 完整。 */
  filesStaleAt: number;
}

/** watcher 申请失败后缓存的存活时间 / 重新申请的间隔。 */
export const WATCH_RETRY_MS = 2000;

export function createMarkdownWorkspaceIndex(deps: MarkdownIndexDeps): MarkdownWorkspaceIndex {
  let cache: RootCache | null = null;
  let unsubscribe: (() => void) | null = null;

  // 释放一个缓存的 watcher。申请还在途 → 等应答:成功才退、失败不退(同 useFsWatcher 的 releaseWatch;立即退的话,申请失败时
  // 减掉的是同窗别处(资源管理器)对同一根的引用)。
  const unwatch = (root: string, epoch: number | undefined): Promise<unknown> =>
    epoch === undefined ? deps.unwatchDir(root) : deps.unwatchDir(root, epoch);
  const dropWatch = (c: RootCache): void => {
    if (c.pending) c.pending.lost = true;
    else if (c.watching) void unwatch(c.root, c.epoch);
  };

  /** 丢弃缓存、释放旧根的 watcher 与 fs 事件订阅(下次使用时重建)。 */
  const release = (): void => {
    unsubscribe?.();
    unsubscribe = null;
    if (cache) dropWatch(cache);
    cache = null;
  };
  const offRoot = deps.onRootChange((root) => {
    if (cache && (root === null || !pathEquals(cache.root, root))) release();
  });

  const dropFacts = (match: (path: string) => boolean): void => {
    if (!cache) return;
    for (const key of [...cache.facts.keys()]) if (match(key)) cache.facts.delete(key);
  };

  const subscribe = (): void => {
    if (unsubscribe) return;
    const offChanged = deps.onDirChanged((dir, names, changeOnly) => {
      const c = cache;
      if (!c || !isSameOrInsidePath(c.root, dir)) return;
      // 只改内容的事件不改文件列表 —— 除非改的是忽略文件(.gitignore / .ignore 原地改写:规则变了,列表要按新规则重扫)
      if (!changeOnly || names === undefined || names.some((n) => n === '.gitignore' || n === '.ignore')) c.files = null;
      if (names === undefined) {
        dropFacts((p) => isSameOrInsidePath(dir, p));
        return;
      }
      const changed = names.map((n) => joinPath(dir, n));
      // 改名 / 删除的是目录时其下文件一并作废
      dropFacts((p) => changed.some((q) => pathEquals(q, p) || isSameOrInsidePath(q, p)));
    });
    const offLost = deps.onWatchLost((p) => {
      const c = cache;
      if (!c || !pathEquals(p, c.root)) return;
      c.watching = false;
      delete c.epoch;
      if (c.pending) c.pending.lost = true;
      c.files = null;
      c.facts.clear();
    });
    unsubscribe = () => {
      offChanged();
      offLost();
    };
  };

  const cacheFor = (root: string): RootCache => {
    if (cache && pathEquals(cache.root, root)) {
      if (!cache.watching && Date.now() >= cache.retryAt) {
        if (cache.retryAt !== 0) {
          cache.files = null;
          cache.facts.clear();
        }
        watch(cache);
      }
      return cache;
    }
    // 已不是当前工作区(切换前发起、迟到的请求):一次性的,不缓存、不申请 watcher
    const current = deps.currentRoot();
    if (current === null || !pathEquals(current, root)) {
      return { root, files: null, filesIgnore: false, facts: new Map(), watching: false, pending: null, retryAt: 0, filesStaleAt: 0 };
    }
    if (cache) dropWatch(cache);
    cache = { root, files: null, filesIgnore: false, facts: new Map(), watching: false, pending: null, retryAt: 0, filesStaleAt: 0 };
    subscribe();
    watch(cache);
    return cache;
  };

  const watch = (c: RootCache): void => {
    c.watching = true;
    c.retryAt = 0;
    // 申请失败:没有事件能让缓存失效 → 缓存只再用 WATCH_RETRY_MS,之后的使用丢弃它、重扫并重新申请(此前一直留着,磁盘上的
    // 改动再也看不到;也不当即丢弃 —— watcher 持续失败时逐键补全会每次全量重扫)
    const failed = (): void => {
      if (cache !== c) return;
      c.watching = false;
      c.retryAt = Date.now() + WATCH_RETRY_MS;
    };
    // 应答前收到 watch-lost 的申请:watching 已复位、下次使用会重新申请 —— 这次迟到的成功是多出来的引用,释放掉(此前留着,
    // 换文件夹只退一次,旧根的 watcher 关不掉)
    const attempt = { lost: false };
    c.pending = attempt;
    deps.watchDir(c.root).then((r) => {
      if (c.pending === attempt) c.pending = null;
      const epoch = watchEpochOf(r);
      if (r.ok && attempt.lost) void unwatch(c.root, epoch);
      else if (r.ok) {
        if (epoch !== undefined) c.epoch = epoch;
      } else if (!attempt.lost) failed();
    }, () => {
      if (c.pending === attempt) c.pending = null;
      if (!attempt.lost) failed();
    });
  };

  const files = (root: string): Promise<WalkResult> => {
    const c = cacheFor(root);
    const ignore = deps.useIgnoreFiles();
    const scan = (): Promise<WalkResult> => walkWorkspaceFiles({ rootPath: root, listDir: deps.scanFiles, useIgnoreFiles: ignore });
    // 有目录读不出被跳过的不完整结果:没有事件能让它失效(目录恢复可读不产生 watcher 事件)→ 只再用 WATCH_RETRY_MS
    const settle = (p: Promise<WalkResult>, r: WalkResult): void => {
      if (c.files !== p) return;
      if (!r.ok) c.files = null; // 失败不缓存(下次重扫)
      else c.filesStaleAt = (r.skippedDirs ?? 0) > 0 ? Date.now() + WATCH_RETRY_MS : 0;
    };
    if (c.files && c.filesIgnore === ignore) {
      const old = c.files;
      if (c.filesStaleAt === 0 || Date.now() < c.filesStaleAt) return old;
      // 到期:这次仍用旧结果,后台重扫一次(目录一直读不出的工作区,逐键补全不必每 WATCH_RETRY_MS 等一次全量扫描);
      // 重扫成功才替换,失败 / 期间缓存已被事件作废 → 不动
      c.filesStaleAt = Number.POSITIVE_INFINITY;
      const next = scan();
      next.then(
        (r) => {
          if (c.files !== old) return;
          if (!r.ok) {
            c.filesStaleAt = Date.now() + WATCH_RETRY_MS;
            return;
          }
          c.files = next;
          settle(next, r);
        },
        () => {
          if (c.files === old) c.filesStaleAt = Date.now() + WATCH_RETRY_MS;
        },
      );
      return old;
    }
    const p = scan();
    c.files = p;
    c.filesIgnore = ignore;
    c.filesStaleAt = 0;
    p.then(
      (r) => settle(p, r),
      () => {
        if (c.files === p) c.files = null;
      },
    );
    return p;
  };

  const readFacts = async (path: string): Promise<MarkdownDocumentFacts | null> => {
    const r = await deps.readFile(path);
    return r.ok ? markdownDocumentFacts(r.data) : null;
  };

  const facts = (root: string, path: string): Promise<MarkdownDocumentFacts | null> => {
    const open = deps.openContent(path);
    if (open !== undefined) return Promise.resolve(markdownDocumentFacts(open));
    const c = cacheFor(root);
    const hit = c.facts.get(path);
    if (hit) return hit;
    const p = readFacts(path).catch(() => null);
    c.facts.set(path, p);
    // 读失败不缓存(可能是暂时的)
    void p.then((f) => {
      if (f === null && c.facts.get(path) === p) c.facts.delete(path);
    });
    return p;
  };

  return {
    files,
    async markdownFiles(root) {
      const r = await files(root).catch(() => null);
      return r?.ok ? r.data.filter((f) => isMarkdownPath(f.absPath)) : [];
    },
    facts,
    async factsOf(root, paths, onProgress) {
      const out = new Map<string, MarkdownDocumentFacts>();
      let next = 0;
      let done = 0;
      const worker = async (): Promise<void> => {
        while (next < paths.length) {
          const path = paths[next++]!;
          const f = await facts(root, path);
          if (f) out.set(path, f);
          done += 1;
          onProgress?.(done, paths.length);
        }
      };
      await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, paths.length) }, worker));
      // 按输入顺序
      const ordered = new Map<string, MarkdownDocumentFacts>();
      for (const p of paths) {
        const f = out.get(p);
        if (f) ordered.set(p, f);
      }
      return ordered;
    },
    dispose() {
      release();
      offRoot();
    },
  };
}

let shared: MarkdownWorkspaceIndex | null = null;

/** 窗口共用的索引(首次使用时创建;接 coApi 与编辑器标签)。 */
export function markdownWorkspaceIndex(): MarkdownWorkspaceIndex {
  shared ??= createMarkdownWorkspaceIndex({
    scanFiles: (p, opts) => coApi.fs.scanFiles(p, opts),
    readFile: (p) => coApi.fs.readFile(p),
    watchDir: (p) => coApi.fs.watchDir(p),
    unwatchDir: (p, epoch) => (epoch === undefined ? coApi.fs.unwatchDir(p) : coApi.fs.unwatchDir(p, epoch)),
    onDirChanged: (cb) => coApi.fs.onDirChanged(cb),
    onWatchLost: (cb) => coApi.fs.onWatchLost(cb),
    openContent: (p) => findEditorFileTabByPath(useEditorStore.getState().tabs, p)?.content,
    useIgnoreFiles: () => (getStoredSettingValue(SEARCH_USE_IGNORE_FILES.id) ?? SEARCH_USE_IGNORE_FILES.default) !== false,
    currentRoot: () => useWorkspaceStore.getState().root,
    onRootChange: (cb) =>
      useWorkspaceStore.subscribe((s, prev) => {
        if (s.root !== prev.root) cb(s.root);
      }),
  });
  return shared;
}
