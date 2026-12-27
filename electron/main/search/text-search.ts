// 工作区文本搜索引擎(在文件中查找,对齐 VSCode Search):在 worker 线程里运行(text-search.worker.ts),也可直接调用(单测)。
// 枚举复用 fs:list-dir 的 walker 与 Quick Open 同一排除表(SEARCH_DEFAULT_EXCLUDE,VSCode files.exclude + search.exclude 默认;
// 构建产物目录不硬排除),跟随符号链接(VSCode search.followSymlinks 默认开;循环检测见 list-dir),并遵从工作区内的 .gitignore / .ignore(VSCode search.useIgnoreFiles);逐文件有界读(≤ SEARCH_MAX_FILE_BYTES,
// 超过 SEARCH_WHOLE_READ_BYTES 的按块流式读、按完整行匹配;只读普通文件、含 NUL 视作二进制;带 BOM 的
// UTF-8 / UTF-16 LE / BE 按 BOM 可逆解码、BOM 不计入列号(VSCode 默认 files.encoding=utf8 时 ripgrep 按 BOM 嗅探);
// 无 BOM 的须是合法 UTF-8,GBK 等不猜编码、跳过),
// 逐行匹配(matchSearchText,renderer 搜已打开编辑器的内存内容用同一实现),命中文件按时间窗攒批经 onFiles 推出;
// 因过大跳过的文件计数并报告路径(renderer 显示「已跳过 N 个大文件」;开头含 NUL 的二进制大文件静默跳过、不计);读不了的子目录跳过并计数(根读不了才整体失败),
// 单个文件读失败(EACCES / EISDIR / ELOOP / ENAMETOOLONG 等)静默跳过该文件。BDD: src/__tests__/workspace-search/

import path from 'node:path';
import { scanDir, type ScanPathFilter } from '../ipc/fs/list-dir';
import { compareSearchPaths } from '../../shared/compare-file-names';
import type { FileHandle } from 'node:fs/promises';
import { openForReadNonBlocking, readBytesCappedFromHandle } from '../lib/read-fh-capped';
import { decodeTextFile, detectEncodingByBom } from '../lib/text-codec';
import { createSearchLineCollector, type SearchLineCollector } from '../../shared/search-editor-lines';
import { countSearchLines } from '../../shared/search-line-break';
import { LIST_DIR_DEFAULT_EXCLUDE, LIST_DIR_UNLIMITED_DEPTH, SEARCH_DEFAULT_EXCLUDE } from '../../shared/fs-limits';
import {
  buildSearchRegExp,
  compileGlobList,
  compileIncludeAncestorDirs,
  compileSearchPathFilter,
  isSearchExcludedFile,
  matchSearchText,
  SEARCH_BATCH_MS,
  SEARCH_MAX_FILE_BYTES,
  SEARCH_MAX_FILES,
  SEARCH_MAX_RESULTS,
  SEARCH_MAX_RESULTS_PER_FILE,
  SEARCH_SKIPPED_LARGE_REPORT_MAX,
  SEARCH_WHOLE_READ_BYTES,
  type SearchFileResult,
  type SearchMatch,
  type SearchQuery,
} from '../../shared/workspace-search';

export interface TextSearchOptions {
  readonly root: string;
  readonly query: SearchQuery;
  /** 一批命中文件(非空)。 */
  readonly onFiles: (files: readonly SearchFileResult[]) => void;
  /** 文件数上限(缺省 SEARCH_MAX_FILES;测试调小)。 */
  readonly maxFiles?: number;
  /** 时钟(攒批用;测试注入)。 */
  readonly now?: () => number;
  /** 文件大小上限 / 整读上限 / 流式块大小(缺省 SEARCH_MAX_FILE_BYTES / SEARCH_WHOLE_READ_BYTES / 1 MiB;测试调小,不建大文件)。 */
  readonly fileLimits?: FileLimits;
}

interface FileLimits {
  readonly maxBytes: number;
  readonly wholeReadBytes: number;
  readonly chunkBytes: number;
}

export interface TextSearchSummary {
  readonly limitHit: boolean;
  readonly filesLimitHit: boolean;
  /** 因超过 SEARCH_MAX_FILE_BYTES 跳过的文件数(含未列入 skippedLargePaths 的)。 */
  readonly skippedLargeCount: number;
  /** 被跳过的大文件绝对路径(至多 SEARCH_SKIPPED_LARGE_REPORT_MAX 个;renderer 扣除已在内存搜索的打开文件)。 */
  readonly skippedLargePaths: readonly string[];
  /** 枚举时因无法读取(无权限 / 路径超长 / I/O 错误)整棵跳过的子目录数(renderer 显示「已跳过 N 个无法读取的目录」)。 */
  readonly skippedUnreadableDirs: number;
}

/** 同时读取的文件数(块内并发、块间按序,结果顺序稳定)。 */
const READ_CHUNK = 16;

export async function runTextSearch(opts: TextSearchOptions): Promise<TextSearchSummary> {
  const { root, query, onFiles } = opts;
  const now = opts.now ?? Date.now;
  const maxFiles = opts.maxFiles ?? SEARCH_MAX_FILES;
  const limits = opts.fileLimits ?? DEFAULT_FILE_LIMITS;
  const regex = buildSearchRegExp(query); // 非法正则在此抛出
  const filter = compileSearchPathFilter(query.include, query.exclude, root);
  const excludeGlob = compileGlobList(query.exclude, root);
  const includeGlob = compileGlobList(query.include, root);
  const includeAncestors = compileIncludeAncestorDirs(query.include, root);
  // 显示 / 过滤 / 与已打开编辑器结果对齐:macOS 上 NFC(见 searchRelPath),其余平台原样(只差规范化的两个名字是不同文件,
  // relPath 也用于搜索编辑器里按根拼回路径);读文件仍用磁盘原样的 e.path。
  const nfc = process.platform === 'darwin';
  const toRel = (full: string): string => {
    const rel = path.relative(root, full).split(path.sep).join('/');
    return nfc ? rel.normalize('NFC') : rel;
  };
  // 包含 / 排除在枚举时生效(VSCode 把 glob 交给 ripgrep 遍历时过滤):范围外的文件不计入 maxFiles。被排除的目录整棵不下钻
  //(排除匹配到目录即其下所有路径都匹配,见 compileGlobList 的「目录下任意路径」,剪枝不改结果);包含只过滤文件、不剪目录
  //(非锚定的包含 glob 可在任意深度命中)。
  const pathFilter: ScanPathFilter = {
    ...(excludeGlob === null ? null : { dir: (full: string) => !excludeGlob(toRel(full)) }),
    // 包含框命中的路径不受忽略文件约束(VSCode 把包含 glob 作 ripgrep `-g` 传入,`-g` 盖过 .gitignore 等忽略规则):包含 `dist` /
    // `*.log` 能搜到被 .gitignore 忽略的 dist/、x.log。此前被忽略的目录不下钻、文件不列出,什么都搜不到
    // 搜索路径(`./dist/sub`)的上级目录(`dist`)同样放行(VSCode spreadGlobComponents),否则被忽略的 dist 不下钻、到不了 sub
    ...(includeGlob === null
      ? null
      : {
          unignore: (full: string, isDirectory: boolean) =>
            includeGlob(toRel(full)) || (isDirectory && includeAncestors !== null && includeAncestors(toRel(full))),
        }),
    file: (full) => {
      const rel = toRel(full);
      if (query.disregardExcludeSettings !== true && isSearchExcludedFile(rel)) return false;
      return filter === null || filter(rel);
    },
  };

  const { entries, skippedDirs: skippedUnreadableDirs, lastFile, fileCount } = await scanDir(root, {
    maxDepth: LIST_DIR_UNLIMITED_DEPTH, // 无深度限制(VSCode / ripgrep 同)
    exclude: query.disregardExcludeSettings === true ? LIST_DIR_DEFAULT_EXCLUDE : SEARCH_DEFAULT_EXCLUDE,
    // 多要一个名额:多出的那个在 → 确有文件没搜(去掉它);正好 maxFiles 个时全部搜过,不报「只搜了一部分」(此前 >= 判定误报)
    maxFiles: maxFiles + 1,
    withStats: false,
    useIgnoreFiles: query.disregardIgnoreFiles !== true,
    // VSCode search.followSymlinks 默认开(ripgrep --follow):链接到的目录 / 文件照常搜,结果路径用链接路径;循环由 walker 检测
    followSymlinks: true,
    pathFilter,
  });
  const files: { abs: string; rel: string }[] = [];
  // 按 scanDir 计入名额的数(只数普通文件):FIFO / socket 也列在 entries 里但不占名额,自己数非目录项会误判超限、删掉一个真实文件
  const filesLimitHit = fileCount > maxFiles;
  for (const e of entries) {
    if (!e.isDirectory && !(filesLimitHit && e.path === lastFile)) files.push({ abs: e.path, rel: toRel(e.path) });
  }
  // 结果次序同 VSCode search.sortOrder: default(comparePaths:逐级、同目录文件先于子目录),与搜索编辑器一致;walker 的输出
  // 是每层「目录优先 + 文件名」重排过的,直接用会把同一目录的结果打散。
  files.sort((a, b) => compareSearchPaths(a.rel, b.rel));

  let total = 0;
  let limitHit = false;
  let skippedLargeCount = 0;
  const skippedLargePaths: string[] = [];
  let pending: SearchFileResult[] = [];
  let lastFlush = now();
  const flush = (): void => {
    if (pending.length === 0) return;
    onFiles(pending);
    pending = [];
  };

  for (let i = 0; i < files.length && !limitHit; i += READ_CHUNK) {
    const chunk = files.slice(i, i + READ_CHUNK);
    const texts = await Promise.all(chunk.map((f) => readSearchableText(f.abs, limits)));
    for (let j = 0; j < chunk.length; j += 1) {
      const text = texts[j];
      const f = chunk[j]!;
      const budget = Math.min(SEARCH_MAX_RESULTS_PER_FILE, SEARCH_MAX_RESULTS - total);
      // 大文件按序逐个流式读(块内其它小文件已并发读完):同时只有一个大文件的一块在内存里
      // 搜索编辑器(query.contextLines):命中行整行预览 + 上下文行;流式读的大文件边读边收集
      const collector = query.contextLines === undefined ? undefined : createSearchLineCollector(query.contextLines);
      const found =
        text === STREAM
          ? await matchLargeFile(f.abs, regex, budget, limits, collector)
          : typeof text === 'string'
            ? matchSearchText(text, regex, budget)
            : text;
      if (found === TOO_LARGE) {
        skippedLargeCount += 1;
        if (skippedLargePaths.length < SEARCH_SKIPPED_LARGE_REPORT_MAX) skippedLargePaths.push(f.abs);
        continue;
      }
      if (found === null || found === undefined) continue;
      if (found.matches.length > 0) {
        pending.push({
          path: f.abs,
          relPath: f.rel,
          matches: found.matches,
          ...(found.more && budget === SEARCH_MAX_RESULTS_PER_FILE ? { truncated: true as const } : {}),
          ...(collector === undefined ? {} : { lines: collectedLines(collector, text, found.matches) }),
        });
        total += found.matches.length;
      }
      if (found.more && total >= SEARCH_MAX_RESULTS) {
        limitHit = true;
        break;
      }
      const t = now();
      if (t - lastFlush >= SEARCH_BATCH_MS) {
        flush();
        lastFlush = t;
      }
    }
  }
  flush();
  return { limitHit, filesLimitHit, skippedLargeCount, skippedLargePaths, skippedUnreadableDirs };
}

/** readSearchableText 的「过大而跳过」标记(与其它跳过原因区分,用于「已跳过 N 个大文件」提示)。 */
const TOO_LARGE: unique symbol = Symbol('too-large');
/** readSearchableText 的「超过整读上限、需流式读」标记(matchLargeFile 另开 fd 读)。 */
const STREAM: unique symbol = Symbol('stream');

const DEFAULT_FILE_LIMITS: FileLimits = {
  maxBytes: SEARCH_MAX_FILE_BYTES,
  wholeReadBytes: SEARCH_WHOLE_READ_BYTES,
  chunkBytes: 1024 * 1024,
};

/**
 * 可搜索的文本(不含 BOM,与编辑器打开后的内容同口径,列号对得上);超过 SEARCH_WHOLE_READ_BYTES → STREAM(不超过
 * SEARCH_MAX_FILE_BYTES)/ TOO_LARGE;其它跳过(符号链接被换入 / 非普通文件 / 无 BOM 且非 UTF-8 / BOM 编码不可逆 / 含 NUL /
 * 读失败)→ null。开头是二进制的大文件静默跳过(null)。BDD: src/__tests__/workspace-search/(search-bom-encoding.spec.ts)
 */
async function readSearchableText(abs: string, limits: FileLimits): Promise<string | typeof TOO_LARGE | typeof STREAM | null> {
  let fh: FileHandle | undefined;
  try {
    fh = await openForReadNonBlocking(abs);
    const r = await readBytesCappedFromHandle(fh, abs, limits.wholeReadBytes);
    if (r.bytes === null) {
      if (await looksBinary(fh)) return null;
      return r.size > limits.maxBytes ? TOO_LARGE : STREAM;
    }
    const text = decodeSearchable(r.bytes);
    return text === null || text.includes('\0') ? null : text;
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {});
  }
}


/**
 * 大文件(> SEARCH_WHOLE_READ_BYTES)流式匹配(VSCode 交给 ripgrep 按行流式搜,无大小上限):按块读、按 BOM 选解码器
 *(无 BOM = 严格 UTF-8;UTF-16 LE / BE 带 BOM;BOM 不计入列号,同整读路径),每块只匹配到最后一个换行为止的完整行,
 * 余下的半行并入下一块(长行按片累积,不反复拼接);行号接着数。命中数到 budget 即停读。读的过程中变得超过
 * SEARCH_MAX_FILE_BYTES → TOO_LARGE;非法编码 / 含 NUL / 读失败 → null(整文件跳过,同整读路径)。
 */
async function matchLargeFile(
  abs: string,
  regex: RegExp,
  budget: number,
  limits: FileLimits,
  collector?: SearchLineCollector,
): Promise<{ matches: SearchMatch[]; more: boolean } | typeof TOO_LARGE | null> {
  let fh: FileHandle | undefined;
  try {
    fh = await openForReadNonBlocking(abs);
    const st = await fh.stat();
    if (!st.isFile()) return null;
    if (st.size > limits.maxBytes) return TOO_LARGE;
    const buf = Buffer.allocUnsafe(limits.chunkBytes);
    const matches: SearchMatch[] = [];
    let decoder: InstanceType<typeof TextDecoder> | undefined;
    let pos = 0;
    let lineBase = 0;
    let partial: string[] = []; // 尚未遇到换行的行尾片段
    const matchBlock = (block: string, last: boolean): boolean => {
      const found = matchSearchText(block, regex, budget - matches.length, lineBase);
      for (const m of found.matches) matches.push(m);
      collector?.feed(block, lineBase, found.matches, last);
      lineBase += countSearchLines(block);
      return found.more;
    };
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, limits.chunkBytes, pos);
      if (bytesRead === 0) break;
      pos += bytesRead;
      if (pos > limits.maxBytes) return TOO_LARGE;
      const bytes = buf.subarray(0, bytesRead);
      decoder ??= new TextDecoder(streamEncodingLabel(bytes), { fatal: true });
      const piece = decoder.decode(bytes, { stream: true });
      if (piece.includes('\0')) return null;
      const cut = piece.lastIndexOf('\n');
      if (cut < 0) {
        partial.push(piece);
        continue;
      }
      partial.push(piece.slice(0, cut));
      let block = partial.join('');
      // 切在 `\r\n` 的 `\n` 上:块尾的 `\r` 属于这个换行,不是又一个只用 `\r` 的换行(否则多数出一行)
      if (block.endsWith('\r')) block = block.slice(0, -1);
      partial = [piece.slice(cut + 1)];
      if (matchBlock(block, false)) return { matches, more: true };
    }
    const tail = decoder?.decode() ?? '';
    if (tail.includes('\0')) return null;
    partial.push(tail);
    return { matches, more: matchBlock(partial.join(''), true) };
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {});
  }
}

/** 搜索编辑器的结果行:整读的文件现收集;流式读的已在读的过程中喂给 collector(text 为 STREAM)。 */
function collectedLines(collector: SearchLineCollector, text: unknown, matches: readonly SearchMatch[]): [number, string][] {
  if (typeof text === 'string') collector.feed(text, 0, matches, true);
  return collector.lines();
}

/** 按 BOM 选流式解码器(TextDecoder 会吃掉匹配编码的 BOM);无 BOM → UTF-8(同整读路径:不猜 UTF-16 / GBK)。 */
function streamEncodingLabel(head: Uint8Array): string {
  const bom = detectEncodingByBom(head);
  return bom === 'utf16le' ? 'utf-16le' : bom === 'utf16be' ? 'utf-16be' : 'utf-8';
}

/** 大文件先看开头:二进制(无 BOM 且含 NUL,ripgrep / git 同口径)静默跳过,不流式读、也不计入「已跳过的大文件」(VSCode 不提示二进制)。 */
const BINARY_SNIFF_BYTES = 8192;
async function looksBinary(fh: FileHandle): Promise<boolean> {
  const buf = Buffer.alloc(BINARY_SNIFF_BYTES);
  const { bytesRead } = await fh.read(buf, 0, BINARY_SNIFF_BYTES, 0);
  const head = buf.subarray(0, bytesRead);
  return detectEncodingByBom(head) === null && head.includes(0);
}

/** 带 BOM → 按 BOM 的编码(编辑器打开同一实现);否则严格 UTF-8(无 BOM 的 UTF-16 / GBK 等不猜,同改动前)。 */
function decodeSearchable(bytes: Uint8Array): string | null {
  if (detectEncodingByBom(bytes) !== null) {
    const d = decodeTextFile(bytes);
    return d.ok ? d.text : null;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}
