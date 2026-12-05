// Markdown 内嵌本地图片的读取与外部变更刷新(编辑 / 预览模式同一 nodeView,见 markdown-image-view)。
// BDD: src/__tests__/editor-image-preview/
// 对齐 VSCode markdown 预览 #updateImageWatchers(extensions/markdown-language-features/src/preview/preview.ts):为每个本地图片
// 建文件监视,变化即刷新。Continuo 复用图片 tab / 外部文件同步的同一事件源:fs:dir-changed(工作区根 watcher、Explorer 展开目录、
// 工作区外可见文件的父目录)与本地 watch-restored(watcher 重装 / 工作区外文件 stat 变化)—— 不另装 watcher。
// 同一图片(同一文档)多处引用共用一条记录:一次读取、一次去抖,结果分发给全部引用;读取串行(在途期间的变化合并为尾随一次)。
// 全局只在有被监视图片时订阅一次事件;最后一个引用销毁即取消订阅。
import { coApi } from '@/lib/co-api';
import { onWatchRestored } from '@/lib/fs-watch-restored';
import {
  basename,
  dirname,
  isPathSeparatorCode,
  isSameOrInsidePath,
  pathEquals,
  realPathInRootSpelling,
  stripRootPrefix,
} from '@/lib/path-cross';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';

/** 读取结果:data URL;null = 读不到(不存在 / 被拒 / 通道异常)。 */
export type MarkdownImageRead = string | null;
type Listener = (read: MarkdownImageRead) => void;

/** 变化事件后的去抖(连续写入 / 先删后建只读一次最终内容)。 */
export const MARKDOWN_IMAGE_RELOAD_DEBOUNCE_MS = 100;

interface Entry {
  readonly absPath: string;
  readonly docPath: string | null;
  readonly listeners: Set<Listener>;
  /**
   * 图片经符号链接到达时的真实路径(fs:read-image 带回,换成工作区根的写法):事件同时按它匹配 —— watcher 上报的是被实际修改的
   * 目录项(链接目标),同 useExternalFileSync 对 symlink tab 按 realPath 匹配。读不到时保留上次的(目标被删后再建仍能命中)。
   */
  realPath: string | undefined;
  /** 最近一次读取结果(新引用直接复用);undefined = 尚未读完。 */
  last: MarkdownImageRead | undefined;
  inFlight: boolean;
  pending: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const entries = new Map<string, Entry>();
let unsubscribe: (() => void) | null = null;

// 文件名匹配键:大小写 + Unicode NFC 折叠(同 navigation-history foldFileName,宁多读不漏读)
const fold = (name: string): string => lowerIfNeeded(name.normalize('NFC'));

function read(entry: Entry): void {
  if (entry.inFlight) {
    entry.pending = true;
    return;
  }
  entry.inFlight = true;
  const opts = entry.docPath === null ? { workspaceOnly: true } : { workspaceOnly: true, documentPath: entry.docPath };
  const done = (r: MarkdownImageRead): void => {
    entry.inFlight = false;
    if (entry.pending) {
      entry.pending = false;
      read(entry); // 在途期间又变了:中间结果作废,读最终内容
      return;
    }
    entry.last = r;
    for (const l of [...entry.listeners]) l(r);
  };
  coApi.fs.readImage(entry.absPath, opts).then(
    (r) => {
      if (r.ok) {
        const rp = r.data.realPath;
        entry.realPath =
          typeof rp === 'string' && rp.length > 0 ? realPathInRootSpelling(rp, useWorkspaceStore.getState().root) : undefined;
      }
      done(r.ok ? r.data.dataUrl : null);
    },
    () => done(null),
  );
}

function schedule(entry: Entry): void {
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    entry.timer = null;
    if (entries.get(keyOf(entry.absPath, entry.docPath)) === entry) read(entry);
  }, MARKDOWN_IMAGE_RELOAD_DEBOUNCE_MS);
}

/**
 * dir-changed 命中:图片直接在该目录且文件名在变更集合里(无集合 = 整个目录);或图片在该目录子树深处、相对路径首段在集合里
 *(目录改名 / 移动 / 删除只报目录名,同 useExternalFileSync subtreeHit)。
 */
function dirChangeHits(absPath: string, dir: string, names: ReadonlySet<string> | null): boolean {
  if (pathEquals(dirname(absPath), dir)) return names === null || names.has(fold(basename(absPath)));
  if (names === null || !isSameOrInsidePath(dir, absPath)) return false;
  const rel = stripRootPrefix(dir, absPath);
  let i = 0;
  while (i < rel.length && !isPathSeparatorCode(rel.charCodeAt(i))) i++;
  return names.has(fold(rel.slice(0, i)));
}

function ensureSubscribed(): void {
  if (unsubscribe !== null) return;
  const offDir = coApi.fs.onDirChanged((dir, files) => {
    const names = files ? new Set(files.map(fold)) : null;
    for (const e of entries.values()) {
      if (dirChangeHits(e.absPath, dir, names) || (e.realPath !== undefined && dirChangeHits(e.realPath, dir, names))) {
        schedule(e);
      }
    }
  });
  const offRestored = onWatchRestored((dir) => {
    for (const e of entries.values()) {
      if (isSameOrInsidePath(dir, e.absPath) || (e.realPath !== undefined && isSameOrInsidePath(dir, e.realPath))) schedule(e);
    }
  });
  unsubscribe = () => {
    offDir();
    offRestored();
  };
}

const keyOf = (absPath: string, docPath: string | null): string => `${docPath ?? ''}\u0000${absPath}`;

/**
 * 读取本地图片并在磁盘变化时重读:onRead 先收到首次结果,之后每次变化(含删除 → null、再建 → data URL)再收到。返回取消函数。
 * docPath = 引用它的 md 文件(fs:read-image documentPath:工作区外文档所在目录的读取许可)。
 */
export function watchMarkdownImage(absPath: string, docPath: string | null, onRead: Listener): () => void {
  const key = keyOf(absPath, docPath);
  let entry = entries.get(key);
  if (entry === undefined) {
    entry = {
      absPath,
      docPath,
      listeners: new Set(),
      realPath: undefined,
      last: undefined,
      inFlight: false,
      pending: false,
      timer: null,
    };
    entries.set(key, entry);
    ensureSubscribed();
    entry.listeners.add(onRead);
    read(entry);
  } else {
    entry.listeners.add(onRead);
    const last = entry.last;
    // 已有结果:复用,不再读(异步回调,与首次读取的时序一致)
    if (last !== undefined && !entry.inFlight) queueMicrotask(() => entry!.listeners.has(onRead) && onRead(last));
  }
  const own = entry;
  return () => {
    own.listeners.delete(onRead);
    if (own.listeners.size > 0 || entries.get(key) !== own) return;
    entries.delete(key);
    if (own.timer !== null) clearTimeout(own.timer);
    if (entries.size === 0 && unsubscribe !== null) {
      unsubscribe();
      unsubscribe = null;
    }
  };
}
