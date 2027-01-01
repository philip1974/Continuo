// 搜索编辑器的一次搜索(VSCode SearchEditor.doRunSearch):与搜索视图同一后端(main worker,search:start / search:event)与同一
// 选项口径(正则 / 大小写 / 全词、包含 / 排除、「使用排除设置与忽略文件」+ 设置 search.useIgnoreFiles),另带 contextLines 取整行
// 预览与上下文行。已打开的编辑器在内存内容上搜(含未保存修改,含工作区根外的文件与无标题编辑器,同搜索视图),覆盖磁盘上同一文件
// 的结果(open-editor-search)。每个搜索编辑器
// 一个单飞槽位(slot):不打断搜索视图与其它搜索编辑器的搜索。STALE(main 的根登记没跟上)按搜索视图同一约定重发。
// 结果在 done 后一次交出(VSCode 搜索编辑器同样在搜索完成后整体写入结果)。BDD: src/__tests__/search-editor/

import { coApi } from '@/lib/co-api';
import { clampSearchQuery } from '@/lib/search-query';
import { sliceCodeUnits } from '../../../electron/shared/slice-code-units';
import { useEditorStore } from '@/stores/editor.store';
import { getStoredSettingValue } from '@/plugins/settings/values-store';
import { SEARCH_USE_IGNORE_FILES } from '@/plugins/settings/core-setting-specs';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { buildSearchRegExp, SEARCH_GLOB_MAX, type SearchEvent, type SearchQuery } from '../../../electron/shared/workspace-search';
import { SEARCH_CONTEXT_LINES_MAX } from '../../../electron/shared/search-editor-lines';
import { mergeDiskBatch, searchOpenEditors } from '../Search/open-editor-search';
import { SEARCH_STALE_RETRY_MAX, SEARCH_STALE_RETRY_MS } from '../Search/search-store';
import { searchEditorFileLabel, type SearchEditorConfig, type SearchEditorFileResult } from './search-editor-serialization';

export type SearchEditorRunOutcome =
  | { readonly kind: 'done'; readonly files: readonly SearchEditorFileResult[]; readonly limitHit: boolean }
  | { readonly kind: 'error'; readonly code: string; readonly message: string };

export interface SearchEditorRun {
  readonly done: Promise<SearchEditorRunOutcome>;
  /** 取消(新查询 / 关闭编辑器);done 不再 resolve。 */
  cancel(): void;
}

let seq = 0;

/** 配置 → 后端查询(contextLines 截到上限)。 */
export function searchEditorQuery(config: SearchEditorConfig): SearchQuery {
  const ignoreFilesOn = (getStoredSettingValue(SEARCH_USE_IGNORE_FILES.id) ?? SEARCH_USE_IGNORE_FILES.default) !== false;
  // 超长查询 / 包含 / 排除(粘贴、打开 VSCode 存的 .code-search)同搜索视图截断,不让整次搜索被 IPC 校验拒成「请求无效」
  return {
    pattern: clampSearchQuery(config.query),
    isRegex: config.isRegexp,
    matchCase: config.isCaseSensitive,
    wholeWord: config.matchWholeWord,
    include: sliceCodeUnits(config.filesToInclude, SEARCH_GLOB_MAX),
    exclude: sliceCodeUnits(config.filesToExclude, SEARCH_GLOB_MAX),
    // VSCode QueryBuilder:disregardIgnoreFiles = !useExcludeSettingsAndIgnoreFiles || !search.useIgnoreFiles(同搜索视图)
    ...(!config.useExcludeSettingsAndIgnoreFiles || !ignoreFilesOn ? { disregardIgnoreFiles: true } : null),
    ...(config.useExcludeSettingsAndIgnoreFiles ? null : { disregardExcludeSettings: true }),
    contextLines: Math.max(0, Math.min(SEARCH_CONTEXT_LINES_MAX, Math.floor(config.contextLines) || 0)),
  };
}

/** 发起一次搜索(slot = 该搜索编辑器的单飞槽位;调用方保证查询非空且正则合法)。 */
export function runSearchEditorSearch(config: SearchEditorConfig, root: string, slot: string): SearchEditorRun {
  seq += 1;
  const id = `search-editor-${String(seq)}`;
  const query = searchEditorQuery(config);
  // 含工作区根外的已打开文件与无标题编辑器(同搜索视图;VSCode 搜索编辑器同走 getLocalResults)
  const local = searchOpenEditors(useEditorStore.getState().tabs, root, query, buildSearchRegExp(query), { outsideRoot: true });
  const files = [...local.files];
  let count = local.resultCount;
  let limitHit = local.limitHit;
  let live = true;
  let staleTimer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | null = null;
  let resolve!: (o: SearchEditorRunOutcome) => void;
  const done = new Promise<SearchEditorRunOutcome>((r) => {
    resolve = r;
  });
  const finish = (o: SearchEditorRunOutcome): void => {
    if (!live) return;
    live = false;
    clearTimeout(staleTimer);
    unsubscribe?.();
    resolve(o);
  };
  const onEvent = (e: SearchEvent): void => {
    if (!live || e.searchId !== id) return;
    if (e.kind === 'files') {
      if (limitHit) return;
      const merged = mergeDiskBatch(e.files, local.searched, count);
      if (merged.limitHit) limitHit = true;
      files.push(...merged.files);
      count += merged.added;
      return;
    }
    if (e.kind === 'error') {
      finish({ kind: 'error', code: e.code, message: e.message });
      return;
    }
    finish({
      kind: 'done',
      files: files.map((f) => ({
        label: searchEditorFileLabel(f),
        relPath: f.relPath,
        ...(f.outsideRoot === true ? { outsideRoot: true as const } : {}),
        matches: f.matches,
        lines: new Map(f.lines ?? []),
      })),
      // 单个文件超过每文件上限被截断(main 标 truncated):同样提示结果被截断(此前计数偏少且无提示)
      limitHit: limitHit || e.limitHit || files.some((f) => f.truncated === true),
    });
  };
  const fail = (err: unknown): void =>
    finish({ kind: 'error', code: 'EXCEPTION', message: err instanceof Error ? err.message : String(err) });
  const start = (attempt: number): void => {
    try {
      coApi.search.start(id, query, root, slot).then((r) => {
        if (!r.ok) {
          finish({ kind: 'error', code: r.code, message: r.message });
          return;
        }
        if (r.data === null || r.data === undefined || !live) return;
        if (attempt >= SEARCH_STALE_RETRY_MAX) {
          finish({ kind: 'error', code: ERROR_CODES.BAD_ROOT, message: 'workspace folder is not registered for this window' });
          return;
        }
        staleTimer = setTimeout(() => {
          if (live) start(attempt + 1);
        }, SEARCH_STALE_RETRY_MS);
      }, fail);
    } catch (err) {
      fail(err);
    }
  };
  try {
    unsubscribe = coApi.search.onEvent(onEvent);
  } catch (err) {
    fail(err);
    return { done, cancel: () => {} };
  }
  start(0);
  return {
    done,
    cancel: () => {
      if (!live) return;
      live = false;
      clearTimeout(staleTimer);
      unsubscribe?.();
      try {
        void coApi.search.cancel(id).catch(() => {});
      } catch {
        // 取消失败无需处理:迟到的事件按 searchId 丢弃
      }
    },
  };
}
