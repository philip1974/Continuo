// 工作区 Markdown 索引(VSCode vscode-markdown-languageservice MdWorkspaceInfoCache 的极简对应):链接路径补全、⌘P `#` 工作区符号、
// 查找文件引用共用。
// - 文件列表:Quick Open 同一扫描(walk-files:工作区扫描排除表 + search.useIgnoreFiles),按需扫一次后缓存;
// - 每篇 Markdown 的标题与链接:按需读取并解析(一次解析得到两者),缓存到文件变化为止;已打开的标签用编辑器里的内容
//  (含未保存修改,不缓存 —— VSCode 同:打开的文档以内存内容为准);
// - 失效:缓存建立时为工作区根申请一个 watcher(main 按路径引用计数,与资源管理器 / 外部同步共用同一个),fs:dir-changed 到达 →
//   命中的文件(或整个目录:平台没给文件名时)的解析结果作废;有新建 / 删除 / 改名(非 changeOnly)→ 文件列表作废;
//   watcher 失效(fs:watch-lost)→ 全部作废、下次使用时重新申请。切换工作区 → 全部丢弃、释放旧根的 watcher。
//   Linux 的根 watcher 不递归:深层目录的变化可能收不到(与外部同步同一限制)。
// - 读盘有界并发(READ_CONCURRENCY);超过 MAX_DOCUMENT_CHARS 的文档不解析(当作没有标题 / 链接)。
// BDD: src/__tests__/markdown-workspace-index/

import { coApi } from '@/lib/co-api';
import { isSameOrInsidePath, joinPath, pathEquals } from '@/lib/path-cross';
import { useEditorStore } from '@/stores/editor.store';
import { getStoredSettingValue } from '@/plugins/settings/values-store';
import { SEARCH_USE_IGNORE_FILES } from '@/plugins/settings/core-setting-specs';
import { walkWorkspaceFiles, type ListDirFn, type WalkResult } from '@/plugins/quick-open/walk-files';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';
import { headingsOf, parseMarkdownSource, type MarkdownHeading } from './markdown-fragment';
import { linksOf, type MarkdownLinkRef } from './markdown-document-links';
import { findEditorFileTabByPath } from './editor-tab-lookup';
import { isMarkdownPath } from './editor-path-utils';

export interface MarkdownDocumentFacts {
  readonly headings: readonly MarkdownHeading[];
  readonly links: readonly MarkdownLinkRef[];
}

/** 已解析文档的标题与链接(纯函数;单测与已打开标签直接用)。 */
export function markdownDocumentFacts(source: string): MarkdownDocumentFacts {
  if (source.length > MAX_DOCUMENT_CHARS) return EMPTY_FACTS;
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
  readonly watchDir: (path: string) => Promise<{ ok: boolean }>;
  readonly unwatchDir: (path: string) => Promise<unknown>;
  readonly onDirChanged: (cb: (dir: string, files?: readonly string[], changeOnly?: boolean) => void) => () => void;
  readonly onWatchLost: (cb: (path: string) => void) => () => void;
  /** 已打开标签的内容(没打开 → undefined)。 */
  readonly openContent: (path: string) => string | undefined;
  readonly useIgnoreFiles: () => boolean;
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
  /** 释放 watcher 与订阅(单测用)。 */
  dispose(): void;
}

interface RootCache {
  readonly root: string;
  files: Promise<WalkResult> | null;
  filesIgnore: boolean;
  readonly facts: Map<string, Promise<MarkdownDocumentFacts | null>>;
  watching: boolean;
}

export function createMarkdownWorkspaceIndex(deps: MarkdownIndexDeps): MarkdownWorkspaceIndex {
  let cache: RootCache | null = null;
  let unsubscribe: (() => void) | null = null;

  const dropFacts = (match: (path: string) => boolean): void => {
    if (!cache) return;
    for (const key of [...cache.facts.keys()]) if (match(key)) cache.facts.delete(key);
  };

  const subscribe = (): void => {
    if (unsubscribe) return;
    const offChanged = deps.onDirChanged((dir, names, changeOnly) => {
      const c = cache;
      if (!c || !isSameOrInsidePath(c.root, dir)) return;
      if (!changeOnly) c.files = null;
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
      if (!cache.watching) watch(cache);
      return cache;
    }
    if (cache?.watching) void deps.unwatchDir(cache.root);
    cache = { root, files: null, filesIgnore: false, facts: new Map(), watching: false };
    subscribe();
    watch(cache);
    return cache;
  };

  const watch = (c: RootCache): void => {
    c.watching = true;
    deps.watchDir(c.root).then(
      (r) => {
        if (!r.ok && cache === c) c.watching = false;
      },
      () => {
        if (cache === c) c.watching = false;
      },
    );
  };

  const files = (root: string): Promise<WalkResult> => {
    const c = cacheFor(root);
    const ignore = deps.useIgnoreFiles();
    if (c.files && c.filesIgnore === ignore) return c.files;
    const p = walkWorkspaceFiles({ rootPath: root, listDir: deps.scanFiles, useIgnoreFiles: ignore });
    c.files = p;
    c.filesIgnore = ignore;
    // 失败不缓存(下次重扫)
    p.then(
      (r) => {
        if (!r.ok && c.files === p) c.files = null;
      },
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
      unsubscribe?.();
      unsubscribe = null;
      if (cache?.watching) void deps.unwatchDir(cache.root);
      cache = null;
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
    unwatchDir: (p) => coApi.fs.unwatchDir(p),
    onDirChanged: (cb) => coApi.fs.onDirChanged(cb),
    onWatchLost: (cb) => coApi.fs.onWatchLost(cb),
    openContent: (p) => findEditorFileTabByPath(useEditorStore.getState().tabs, p)?.content,
    useIgnoreFiles: () => (getStoredSettingValue(SEARCH_USE_IGNORE_FILES.id) ?? SEARCH_USE_IGNORE_FILES.default) !== false,
  });
  return shared;
}
