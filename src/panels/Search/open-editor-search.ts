// 在文件中查找 · 已打开编辑器的内存内容搜索(VSCode searchService.getLocalResults):已打开的文本编辑器按 store 里的
// 当前内容(含未保存修改、不受 SEARCH_MAX_FILE_BYTES 限制)匹配,结果覆盖 main 从磁盘搜到的同一文件。匹配规则与 worker 同一实现
//(matchSearchText:逐行、UTF-16 列号、正则 / 大小写 / 全词、每文件 / 总数上限),根下的包含 / 排除 glob 与工作区排除表同口径;
// 根外文件与无标题编辑器(搜索视图传 outsideRoot)按 VSCode 根外规则过滤(compileOutsideRootFilter)。
// 只读 editor.store 的 state,不改它。BDD: src/__tests__/workspace-search/(search-open-editors.spec.ts)

import { backslashIsSeparator, containmentFold, isMacRuntime, isSameOrInsidePath, pathEquals, stripRootPrefix } from '@/lib/path-cross';
import { compareSearchPaths } from '../../../electron/shared/compare-file-names';
import { LIST_DIR_DEFAULT_EXCLUDE, SEARCH_DEFAULT_EXCLUDE } from '../../../electron/shared/fs-limits';
import { holdsImageFingerprint } from '@/panels/Editor/editor-image';
import { collectSearchEditorLines } from '../../../electron/shared/search-editor-lines';
import { isUntitledPath, searchEditorUntitledNumberOf } from '../../../electron/shared/untitled';
import {
  compileOutsideRootFilter,
  compileSearchPathFilter,
  isSearchExcludedFile,
  matchSearchText,
  SEARCH_MAX_RESULTS,
  SEARCH_MAX_RESULTS_PER_FILE,
  type SearchFileResult,
  type SearchQuery,
} from '../../../electron/shared/workspace-search';

export interface OpenEditorDoc {
  readonly filePath: string;
  readonly content: string;
  /** 内容类别与路径不符时的标记(见 EditorTab.contentKind)。 */
  readonly contentKind?: 'image' | 'text';
}

export interface OpenEditorSearch {
  /** 有命中的已打开文件(按 tab 顺序)。 */
  readonly files: readonly SearchFileResult[];
  readonly resultCount: number;
  /** 总结果达 SEARCH_MAX_RESULTS。 */
  readonly limitHit: boolean;
  /** 已在内存里搜过的文件(无论有无命中)的覆盖键:main 返回的同键结果丢弃。 */
  readonly searched: ReadonlySet<string>;
}

const EXCLUDED_SEGMENTS: ReadonlySet<string> = new Set(SEARCH_DEFAULT_EXCLUDE);
// 「使用排除设置与忽略文件」关:只排除版本控制元数据等(同 main 的 LIST_DIR_DEFAULT_EXCLUDE)
const DEFAULT_EXCLUDED_SEGMENTS: ReadonlySet<string> = new Set(LIST_DIR_DEFAULT_EXCLUDE);

/** 覆盖键:相对工作区根的 `/` 路径,按平台大小写策略折叠(与 main 结果的 relPath 对齐)。 */
export function searchOverrideKey(relPath: string, fold: (s: string) => string = containmentFold()): string {
  return fold(relPath);
}

/**
 * `\` → `/`,只在 `\` 是分隔符时(Windows / Windows 形态路径;同 main `split(path.sep)`):macOS / Linux 上 `a\b.txt`
 * 是一个文件,换成 `a/b.txt` 与磁盘结果对不上键 → 同一文件出现两次,打开的是不存在的路径。
 */
function toSlashes(like: string, p: string): string {
  return backslashIsSeparator(like) ? p.replace(/\\/g, '/') : p;
}

/** macOS 上 NFC(与 main 结果同口径);其余平台原样:只差规范化的两个名字是不同文件(VSCode 按 URI 精确去重)。 */
function nfcOnMac(p: string): string {
  return isMacRuntime() ? p.normalize('NFC') : p;
}

/** 绝对路径 → 相对根的 `/` 路径(macOS 上 NFC,与 main 结果的 relPath 同口径);不在根下 → null。 */
export function searchRelPath(root: string, absPath: string): string | null {
  if (!isSameOrInsidePath(root, absPath)) return null;
  const rel = nfcOnMac(toSlashes(absPath, stripRootPrefix(root, absPath)));
  return rel === '' ? null : rel;
}

/**
 * 已打开编辑器结果的 relPath(见 SearchFileResult.relPath):根下 → 相对路径;无标题 → 其标识;根外 → 绝对路径(`/` 分隔、NFC)。
 * 后两者 outsideRoot(与根下的相对路径不重合:相对路径不以 `/` / 盘符开头)。根本身 → null。
 */
export function openEditorRelPath(root: string, path: string): { readonly relPath: string; readonly outsideRoot: boolean } | null {
  if (isUntitledPath(path)) return { relPath: path, outsideRoot: true };
  const rel = searchRelPath(root, path);
  if (rel !== null) return { relPath: rel, outsideRoot: false };
  return pathEquals(root, path) ? null : { relPath: nfcOnMac(toSlashes(path, path)), outsideRoot: true };
}

/** 根外资源参与包含 / 排除匹配的路径(VSCode 按 resource.fsPath:根外文件 = 绝对路径,无标题 = `Untitled-N`)。 */
function outsideRootMatchPath(relPath: string): string {
  return relPath.startsWith(UNTITLED_SCHEME) ? relPath.slice(UNTITLED_SCHEME.length) : relPath;
}
const UNTITLED_SCHEME = 'untitled:';

/**
 * 结果文件的资源名(右键「排除 / 包含此文件类型」取类型、打开失败提示用):末段;无标题 = `Untitled-N`(VSCode 资源名,不随界面语言)。
 */
export function searchResultFileName(file: Pick<SearchFileResult, 'relPath'>): string {
  const p = outsideRootMatchPath(file.relPath);
  return p.slice(p.lastIndexOf('/') + 1) || p;
}

export interface SearchOpenEditorsOptions {
  /**
   * 工作区根外的已打开编辑器(根外文件、无标题)也搜(VSCode getLocalResults 遍历所有已打开的文本模型,`untitled` 明确放行;按
   * createQueryResourceFilter 的根外规则过滤,见 compileOutsideRootFilter)。搜索视图用;搜索编辑器的结果按相对路径标注,不传。
   */
  readonly outsideRoot?: boolean;
}

export function searchOpenEditors(
  docs: readonly OpenEditorDoc[],
  root: string,
  query: SearchQuery,
  regex: RegExp,
  opts: SearchOpenEditorsOptions = {},
): OpenEditorSearch {
  const fold = containmentFold();
  const filter = compileSearchPathFilter(query.include, query.exclude, root);
  const outsideFilter = opts.outsideRoot === true ? compileOutsideRootFilter(query.include, query.exclude) : null;
  const excluded = query.disregardExcludeSettings === true ? DEFAULT_EXCLUDED_SEGMENTS : EXCLUDED_SEGMENTS;
  const files: SearchFileResult[] = [];
  const searched = new Set<string>();
  let total = 0;
  let limitHit = false;
  for (const doc of docs) {
    if (limitHit) break;
    if (holdsImageFingerprint(doc)) continue; // 图片 tab 的 content 是磁盘指纹,不是文本
    const at = openEditorRelPath(root, doc.filePath);
    if (at === null) continue;
    const rel = at.relPath;
    if (at.outsideRoot) {
      if (outsideFilter === null) continue;
      // 未保存的搜索编辑器 / 根外的 .code-search(VSCode 跳过搜索结果语言的模型);根外不用工作区排除表(只作用于文件夹内)
      if (searchEditorUntitledNumberOf(doc.filePath) !== null) continue;
      if (query.disregardExcludeSettings !== true && isSearchExcludedFile(rel)) continue;
      if (!outsideFilter(outsideRootMatchPath(rel))) continue;
    } else {
      if (rel.split('/').some((seg) => excluded.has(seg))) continue; // 同 main 的工作区排除表(已打开的被忽略文件照常搜,VSCode 同)
      if (query.disregardExcludeSettings !== true && isSearchExcludedFile(rel)) continue; // search.exclude 的 **/*.code-search
      if (filter !== null && !filter(rel)) continue;
    }
    const key = searchOverrideKey(rel, fold);
    if (searched.has(key)) continue;
    searched.add(key);
    const budget = Math.min(SEARCH_MAX_RESULTS_PER_FILE, SEARCH_MAX_RESULTS - total);
    const found = matchSearchText(doc.content, regex, budget);
    if (found.matches.length > 0) {
      files.push({
        path: doc.filePath,
        relPath: rel,
        ...(at.outsideRoot ? { outsideRoot: true as const } : {}),
        matches: found.matches,
        ...(found.more && budget === SEARCH_MAX_RESULTS_PER_FILE ? { truncated: true as const } : {}),
        // 搜索编辑器:命中行整行预览 + 上下文行(与 main worker 同一实现)
        ...(query.contextLines === undefined ? {} : { lines: collectSearchEditorLines(doc.content, found.matches, query.contextLines) }),
      });
      total += found.matches.length;
    }
    if (found.more && total >= SEARCH_MAX_RESULTS) limitHit = true;
  }
  return { files, resultCount: total, limitHit, searched };
}

/**
 * 结果文件次序(VSCode search.sortOrder: default,同 main 引擎与搜索编辑器):按相对路径 compareSearchPaths;工作区根外的已打开编辑器
 * 排在工作区结果之后(VSCode searchMatchComparer:「其他文件」FolderMatchNoRoot 在工作区文件夹之后),其间同样按路径。
 */
export function compareSearchFiles(a: SearchFileResult, b: SearchFileResult): number {
  return Number(a.outsideRoot === true) - Number(b.outsideRoot === true) || compareSearchPaths(a.relPath, b.relPath);
}

/**
 * 把一批结果按 compareSearchFiles 并入已排好序的列表(VSCode 结果树按比较器排序:内存结果与磁盘结果、先到与后到的批次都
 * 落在各自的位置上,不按到达先后堆在末尾)。批次先自行排序(main 的排序与本进程的区域设置可能不同),再线性归并。
 */
export function mergeSortedSearchFiles(
  sorted: readonly SearchFileResult[],
  batch: readonly SearchFileResult[],
): SearchFileResult[] {
  const incoming = [...batch].sort(compareSearchFiles);
  const out: SearchFileResult[] = [];
  let i = 0;
  let j = 0;
  while (i < sorted.length && j < incoming.length) {
    out.push(compareSearchFiles(incoming[j]!, sorted[i]!) < 0 ? incoming[j++]! : sorted[i++]!);
  }
  while (i < sorted.length) out.push(sorted[i++]!);
  while (j < incoming.length) out.push(incoming[j++]!);
  return out;
}

/**
 * 合并 main 推来的一批磁盘结果:丢弃已在内存里搜过的文件,并把总数截在 SEARCH_MAX_RESULTS(超出 → limitHit,
 * 末个文件的命中截到剩余额度)。
 */
export function mergeDiskBatch(
  incoming: readonly SearchFileResult[],
  searched: ReadonlySet<string>,
  currentCount: number,
): { readonly files: readonly SearchFileResult[]; readonly added: number; readonly limitHit: boolean } {
  const fold = containmentFold();
  const files: SearchFileResult[] = [];
  let added = 0;
  let limitHit = false;
  for (const f of incoming) {
    if (searched.size > 0 && searched.has(searchOverrideKey(f.relPath, fold))) continue;
    const remaining = SEARCH_MAX_RESULTS - currentCount - added;
    if (remaining <= 0) {
      limitHit = true;
      break;
    }
    if (f.matches.length > remaining) {
      const matches = f.matches.slice(0, remaining);
      // 带上下文行(搜索编辑器)时同步去掉被截掉的命中行:留着会被当作上下文行列出。保留到首个被截掉的命中行之前,
      // 最后一个保留命中之后只留与它相连的行(其后的上下文)
      const last = matches.at(-1)!.line;
      // 首个被截掉、且在最后一个保留命中之后的行上的命中(截在同一行的后一个命中上时,该行仍保留)
      const cut = f.matches.slice(remaining).find((m) => m.line > last)?.line ?? Infinity;
      let prev = last;
      const lines = f.lines?.filter(([n]) => {
        if (n <= last) return true;
        if (n >= cut) return false;
        if (n !== prev + 1) return false;
        prev = n;
        return true;
      });
      files.push({ ...f, matches, ...(lines ? { lines } : {}) });
      added += remaining;
      limitHit = true;
      break;
    }
    files.push(f);
    added += f.matches.length;
  }
  return { files, added, limitHit };
}
