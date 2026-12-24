// 工作区文本搜索服务(在文件中查找):每个 webContents 的每个槽位(搜索视图 = 缺省槽位,每个搜索编辑器一个)至多一个在途搜索,
// 新查询只取消同槽位的旧查询(搜索编辑器搜索不打断搜索视图);每个 webContents 至多 SEARCH_SLOTS_PER_TARGET 个在途,超出取消最早的。
// 运行在 worker 线程(VSCode 把 ripgrep 放在独立进程)——
// 用户正则的灾难性回溯 / 大工作区读盘匹配都不占主进程事件循环;取消 = 终止 worker(卡在正则里也能停)。
// worker 工厂注入(生产为 electron-vite `?nodeWorker`,见 ipc/search.ipc.ts;单测注入假 worker)。
// BDD: src/__tests__/workspace-search/

import { z } from 'zod';
import { ERROR_CODES } from '../../shared/error-codes';
import { codedError } from '../../shared/error-message';
import { trySend, type SendTarget } from '../lib/try-send';
import { ROOT_MAX } from '../../shared/window-create-schema';
import {
  buildSearchRegExp,
  SEARCH_CHANNELS,
  SEARCH_START_STALE,
  SEARCH_GLOB_MAX,
  SEARCH_ID_MAX,
  SEARCH_PATTERN_MAX,
  type SearchQuery,
  type SearchStartResult,
} from '../../shared/workspace-search';
import { SEARCH_CONTEXT_LINES_MAX } from '../../shared/search-editor-lines';

/** worker 线程的最小形状(node:worker_threads Worker 满足)。 */
export interface SearchWorkerLike {
  on(event: 'message', cb: (message: unknown) => void): unknown;
  on(event: 'error', cb: (err: Error) => void): unknown;
  on(event: 'exit', cb: (code: number) => void): unknown;
  terminate(): unknown;
}

export type CreateSearchWorker = (data: { root: string; query: SearchQuery }) => SearchWorkerLike;

/** 结果投递目标(webContents):id 作每窗口单飞键。 */
export interface SearchTarget extends SendTarget {
  readonly id: number;
}

/** 每个 webContents 同时在途的搜索数上限(各槽位合计)。 */
export const SEARCH_SLOTS_PER_TARGET = 8;

export interface TextSearchService {
  /** slot:单飞槽位(缺省 = 搜索视图);同一 webContents 同槽位的新查询取消旧查询。 */
  start(target: SearchTarget, searchId: string, query: SearchQuery, root: string, slot?: string): void;
  cancel(targetId: number, searchId: string): void;
  cancelAll(targetId: number): void;
}

export function createTextSearchService(createWorker: CreateSearchWorker): TextSearchService {
  type Entry = { readonly targetId: number; readonly searchId: string; readonly worker: SearchWorkerLike };
  /** 键 `${targetId}\0${slot}`;Map 保持插入顺序 = 开始顺序(超出上限取消最早的)。 */
  const active = new Map<string, Entry>();

  const stop = (key: string): void => {
    const cur = active.get(key);
    if (!cur) return;
    active.delete(key);
    void Promise.resolve(cur.worker.terminate()).catch(() => {});
  };
  const keysOf = (targetId: number): string[] => [...active].filter(([, e]) => e.targetId === targetId).map(([k]) => k);

  return {
    start(target, searchId, query, root, slot = '') {
      const key = `${String(target.id)}\0${slot}`;
      stop(key); // 新查询取消同槽位的旧查询
      const others = keysOf(target.id);
      for (let i = 0; i <= others.length - SEARCH_SLOTS_PER_TARGET; i += 1) {
        // 被挤掉的搜索不是 renderer 自己取消的:给它一个终止事件,否则那一处界面一直停在「搜索中」(同槽位替换 / 显式取消
        // 由 renderer 自己置状态,保持静默)
        const evicted = active.get(others[i]!);
        stop(others[i]!);
        if (evicted) {
          trySend(target, SEARCH_CHANNELS.EVENT, {
            searchId: evicted.searchId,
            kind: 'error',
            code: ERROR_CODES.SEARCH_FAILED,
            message: 'search superseded: too many concurrent searches',
          });
        }
      }
      const worker = createWorker({ root, query });
      const entry: Entry = { targetId: target.id, searchId, worker };
      active.set(key, entry);
      const isCurrent = () => active.get(key) === entry;
      // 投递失败(窗口已销毁 / 重载中)→ 没人收了,终止搜索。
      const deliver = (payload: Record<string, unknown>): void => {
        if (!trySend(target, SEARCH_CHANNELS.EVENT, { searchId, ...payload })) stop(key);
      };
      worker.on('message', (message) => {
        if (!isCurrent() || typeof message !== 'object' || message === null) return;
        const kind = (message as { kind?: unknown }).kind;
        if (kind === 'done' || kind === 'error') active.delete(key);
        deliver(message as Record<string, unknown>);
      });
      worker.on('error', (err) => {
        if (!isCurrent()) return;
        active.delete(key);
        deliver({ kind: 'error', code: ERROR_CODES.SEARCH_FAILED, message: err.message });
      });
      worker.on('exit', (code) => {
        if (!isCurrent()) return; // 已正常结束 / 被取消
        active.delete(key);
        deliver({ kind: 'error', code: ERROR_CODES.SEARCH_FAILED, message: `search worker exited (${code})` });
      });
    },
    cancel(targetId, searchId) {
      for (const key of keysOf(targetId)) if (active.get(key)?.searchId === searchId) stop(key);
    },
    cancelAll(targetId) {
      for (const key of keysOf(targetId)) stop(key);
    },
  };
}

const searchId = () => z.string().min(1).max(SEARCH_ID_MAX);

export const searchStartInputSchema = z
  .object({
    searchId: searchId(),
    /** renderer 当前的工作区根(只与登记根比对,不作搜索根)。 */
    root: z.string().min(1).max(ROOT_MAX),
    query: z
      .object({
        pattern: z.string().min(1).max(SEARCH_PATTERN_MAX),
        isRegex: z.boolean(),
        matchCase: z.boolean(),
        wholeWord: z.boolean(),
        include: z.string().max(SEARCH_GLOB_MAX),
        exclude: z.string().max(SEARCH_GLOB_MAX),
        disregardIgnoreFiles: z.boolean().optional(),
        disregardExcludeSettings: z.boolean().optional(),
        contextLines: z.number().int().min(0).max(SEARCH_CONTEXT_LINES_MAX).optional(),
      })
      .strict(),
    /** 单飞槽位(搜索编辑器各用一个;缺省 = 搜索视图)。 */
    slot: z.string().min(1).max(SEARCH_ID_MAX).optional(),
  })
  .strict();

export const searchCancelInputSchema = z.object({ searchId: searchId() }).strict();

/**
 * search:start:根取自**发送窗口**的工作区登记(只能搜自己窗口打开的文件夹);入参 root 只用于比对 —— 未登记 / 与登记根
 * 不符(换根时搜索视图的 effect 早于 App 的 window:notify-root 跑到这里)→ STALE,不起 worker(否则搜的是上一个文件夹,
 * 或从「未打开文件夹」首次打开时一直报工作区根目录错误);非法正则 → BAD_INPUT(renderer 已先拦,这里兜底,不起 worker)。
 */
export function makeSearchStartHandler(
  service: TextSearchService,
  getRoot: (windowId: number) => string | null,
) {
  return (
    input: z.infer<typeof searchStartInputSchema>,
    win: { readonly id: number },
    target: SearchTarget,
  ): SearchStartResult => {
    const root = getRoot(win.id);
    if (root === null || root !== input.root) return SEARCH_START_STALE;
    try {
      buildSearchRegExp(input.query);
    } catch (err) {
      throw codedError(ERROR_CODES.BAD_INPUT, `invalid regular expression: ${(err as Error).message}`);
    }
    if (input.slot === undefined) service.start(target, input.searchId, input.query, root);
    else service.start(target, input.searchId, input.query, root, input.slot);
    return null;
  };
}
