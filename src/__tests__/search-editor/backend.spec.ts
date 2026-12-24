// BDD: search-editor / 3 后端:query.contextLines → 结果带命中行与上下文行(磁盘 worker 与已打开编辑器同口径);
// slot 单飞槽位:搜索编辑器与搜索视图互不取消;每窗口在途上限;schema 限值;preload 守卫
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTextSearch } from '../../../electron/main/search/text-search';
import {
  createTextSearchService,
  searchStartInputSchema,
  SEARCH_SLOTS_PER_TARGET,
  type SearchWorkerLike,
} from '../../../electron/main/services/text-search.service';
import { searchOpenEditors } from '@/panels/Search/open-editor-search';
import { SEARCH_CONTEXT_LINES_MAX } from '../../../electron/shared/search-editor-lines';
import { buildSearchRegExp, isSearchEvent, type SearchFileResult, type SearchQuery } from '../../../electron/shared/workspace-search';

const query = (o: Partial<SearchQuery> = {}): SearchQuery => ({
  pattern: 'foo',
  isRegex: false,
  matchCase: false,
  wholeWord: false,
  include: '',
  exclude: '',
  ...o,
});

describe('结果行', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'search-editor-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const TEXT = 'one\ntwo foo\nthree\nfour\nfive foo\n';

  it('带 contextLines:磁盘结果附命中行 + 前后各 N 行;不带 → 不附(搜索视图不变)', async () => {
    writeFileSync(path.join(root, 'a.txt'), TEXT);
    const run = async (q: SearchQuery) => {
      const files: SearchFileResult[] = [];
      await runTextSearch({ root, query: q, onFiles: (b) => files.push(...b) });
      return files;
    };
    const [withLines] = await run(query({ contextLines: 1 }));
    expect(withLines!.lines).toEqual([
      [1, 'one'],
      [2, 'two foo'],
      [3, 'three'],
      [4, 'four'],
      [5, 'five foo'],
    ]);
    const [plain] = await run(query());
    expect(plain!.lines).toBeUndefined();
  });

  it('流式读的大文件(超过整读上限,分块匹配)与整读的结果行相同,含跨块的上下文', async () => {
    const lines = Array.from({ length: 400 }, (_, i) => (i % 37 === 5 ? `foo ${String(i)}` : `line ${String(i)}`));
    writeFileSync(path.join(root, 'big.txt'), `${lines.join('\n')}\n`);
    const run = async (limits?: { maxBytes: number; wholeReadBytes: number; chunkBytes: number }) => {
      const files: SearchFileResult[] = [];
      await runTextSearch({ root, query: query({ contextLines: 3 }), onFiles: (b) => files.push(...b), ...(limits ? { fileLimits: limits } : {}) });
      return files[0]!.lines;
    };
    const whole = await run();
    expect(whole!.length).toBeGreaterThan(0);
    for (const chunkBytes of [7, 64, 333]) expect(await run({ maxBytes: 1 << 20, wholeReadBytes: 16, chunkBytes })).toEqual(whole);
  });

  it('流式读:文件以换行结尾、命中在最后几行 → 末尾换行之后不多出一行空的上下文(同整读)', async () => {
    writeFileSync(path.join(root, 'tail.txt'), 'aaa\nbbb\nfoo\n');
    const run = async (limits?: { maxBytes: number; wholeReadBytes: number; chunkBytes: number }) => {
      const files: SearchFileResult[] = [];
      await runTextSearch({ root, query: query({ contextLines: 2 }), onFiles: (b) => files.push(...b), ...(limits ? { fileLimits: limits } : {}) });
      return files[0]!.lines;
    };
    const expected: [number, string][] = [[1, 'aaa'], [2, 'bbb'], [3, 'foo']];
    expect(await run()).toEqual(expected);
    for (const chunkBytes of [1, 4, 64]) expect(await run({ maxBytes: 1 << 20, wholeReadBytes: 4, chunkBytes })).toEqual(expected);
  });

  it('search.exclude 默认的 **/*.code-search:存下的搜索编辑器文件不被搜到;关闭「使用排除设置与忽略文件」照常搜', async () => {
    writeFileSync(path.join(root, 'saved.code-search'), '# Query: foo\n\nfoo\n');
    const rel = async (q: SearchQuery) => {
      const files: SearchFileResult[] = [];
      await runTextSearch({ root, query: q, onFiles: (b) => files.push(...b) });
      return files.map((f) => f.relPath);
    };
    expect(await rel(query())).toEqual([]);
    expect(await rel(query({ disregardExcludeSettings: true }))).toEqual(['saved.code-search']);
    const q = query();
    expect(searchOpenEditors([{ filePath: '/w/s.code-search', content: 'foo' }], '/w', q, buildSearchRegExp(q)).files).toEqual([]);
  });

  it('已打开编辑器的内存搜索同口径附结果行', () => {
    const q = query({ contextLines: 0 });
    const r = searchOpenEditors([{ filePath: '/w/a.txt', content: TEXT }], '/w', q, buildSearchRegExp(q));
    expect(r.files[0]!.lines).toEqual([
      [2, 'two foo'],
      [5, 'five foo'],
    ]);
  });

  it('preload 守卫:合法的 lines 放行,畸形的丢弃', () => {
    const base = { path: '/w/a', relPath: 'a', matches: [] };
    const ev = (lines: unknown) => ({ searchId: 's', kind: 'files', files: [{ ...base, lines }] });
    expect(isSearchEvent(ev([[1, 'x']]))).toBe(true);
    expect(isSearchEvent(ev([[1, 2]]))).toBe(false);
    expect(isSearchEvent(ev([['1', 'x']]))).toBe(false);
    expect(isSearchEvent(ev('x'))).toBe(false);
  });
});

class FakeWorker implements SearchWorkerLike {
  terminated = false;
  on(): this {
    return this;
  }
  terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(1);
  }
}

describe('单飞槽位', () => {
  const setup = () => {
    const workers: FakeWorker[] = [];
    const service = createTextSearchService(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    });
    const target = { id: 1, send: vi.fn(), isDestroyed: () => false };
    return { service, workers, target };
  };

  it('搜索编辑器(slot)的搜索不取消搜索视图(缺省槽位)的,反之亦然;同槽位新查询取消旧查询', () => {
    const { service, workers, target } = setup();
    service.start(target, 'view-1', query(), '/w');
    service.start(target, 'ed-1', query(), '/w', 'editor-a');
    expect(workers.map((w) => w.terminated)).toEqual([false, false]);
    service.start(target, 'view-2', query(), '/w');
    expect(workers.map((w) => w.terminated)).toEqual([true, false, false]);
    service.start(target, 'ed-2', query(), '/w', 'editor-a');
    expect(workers.map((w) => w.terminated)).toEqual([true, true, false, false]);
    service.start(target, 'ed-b', query(), '/w', 'editor-b');
    expect(workers[4]!.terminated).toBe(false);
  });

  it('cancel 按 searchId 只停那一个;cancelAll(窗口离开)停该窗口全部', () => {
    const { service, workers, target } = setup();
    service.start(target, 'view-1', query(), '/w');
    service.start(target, 'ed-1', query(), '/w', 'editor-a');
    service.cancel(target.id, 'ed-1');
    expect(workers.map((w) => w.terminated)).toEqual([false, true]);
    service.start(target, 'ed-2', query(), '/w', 'editor-b');
    service.cancelAll(target.id);
    expect(workers.every((w) => w.terminated)).toBe(true);
  });

  it(`每个窗口至多 ${String(SEARCH_SLOTS_PER_TARGET)} 个在途,超出取消最早的;别的窗口不受影响`, () => {
    const { service, workers, target } = setup();
    const other = { id: 2, send: vi.fn(), isDestroyed: () => false };
    service.start(other, 'o', query(), '/w');
    for (let i = 0; i <= SEARCH_SLOTS_PER_TARGET; i += 1) service.start(target, `s${String(i)}`, query(), '/w', `slot-${String(i)}`);
    expect(workers[0]!.terminated).toBe(false); // 别的窗口
    expect(workers[1]!.terminated).toBe(true); // 最早的
    expect(workers.slice(2).every((w) => !w.terminated)).toBe(true);
    // 被挤掉的那个收到终止事件(边界审计第 110 轮;此前没有任何事件,界面一直停在「搜索中」);只此一个
    const events = target.send.mock.calls.map((c) => c[1] as { searchId: string; kind: string });
    expect(events).toEqual([expect.objectContaining({ searchId: 's0', kind: 'error', code: 'SEARCH_FAILED' })]);
    expect(other.send).not.toHaveBeenCalled();
  });

  it('schema:contextLines 0..上限的整数、slot 限长;超出拒绝', () => {
    const input = (o: object) => ({ searchId: 's', root: '/w', query: query(), ...o });
    expect(searchStartInputSchema.safeParse(input({ query: query({ contextLines: SEARCH_CONTEXT_LINES_MAX }), slot: 'x' })).success).toBe(true);
    expect(searchStartInputSchema.safeParse(input({ query: query({ contextLines: SEARCH_CONTEXT_LINES_MAX + 1 }) })).success).toBe(false);
    expect(searchStartInputSchema.safeParse(input({ query: query({ contextLines: 1.5 }) })).success).toBe(false);
    expect(searchStartInputSchema.safeParse(input({ slot: 'x'.repeat(65) })).success).toBe(false);
  });
});
