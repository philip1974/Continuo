// BDD: markdown-workspace-index / 扫描时有目录读不出被跳过(skippedDirs > 0)的不完整文件列表不长期缓存:只再用 WATCH_RETRY_MS,
// 之后的使用重扫(边界审计第 130 轮)。完整的结果照常缓存。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMarkdownWorkspaceIndex, WATCH_RETRY_MS, type MarkdownIndexDeps } from '@/panels/Editor/markdown-workspace-index';
import type { FsScanFilesData } from '../../../electron/shared/fs-entry';

function setup() {
  let skip = true;
  let changed: ((dir: string, files?: readonly string[], changeOnly?: boolean) => void) | null = null;
  const all = ['/w/a.md', '/w/notes/b.md', '/w/notes/c.md'];
  const scanFiles = vi.fn(async () => {
    const paths = skip ? all.filter((p) => !p.startsWith('/w/notes/')) : all;
    const entries = paths.map((path) => ({ path, name: path.slice(path.lastIndexOf('/') + 1), isDirectory: false }));
    return { ok: true as const, data: { entries, skippedDirs: skip ? 1 : 0 } as unknown as FsScanFilesData };
  });
  const deps: MarkdownIndexDeps = {
    scanFiles,
    readFile: vi.fn(async () => ({ ok: true as const, data: '# t' })),
    watchDir: vi.fn(async () => ({ ok: true })),
    unwatchDir: vi.fn(async () => undefined),
    onDirChanged: (cb) => { changed = cb; return () => { changed = null; }; },
    onWatchLost: () => () => {},
    openContent: () => undefined,
    useIgnoreFiles: () => true,
    currentRoot: () => '/w',
    onRootChange: () => () => {},
  };
  return { index: createMarkdownWorkspaceIndex(deps), scanFiles, recover: () => { skip = false; }, fire: (d: string) => changed?.(d) };
}

afterEach(() => vi.useRealTimers());

describe('Markdown 工作区索引:扫描时有目录被跳过', () => {
  it('不完整的列表只再用 WATCH_RETRY_MS:期内不重扫,到期后的使用触发后台重扫(这次仍用旧的,不等扫描);完整的列表之后一直用缓存', async () => {
    vi.useFakeTimers();
    const { index, scanFiles, recover } = setup();
    expect((await index.markdownFiles('/w')).map((f) => f.absPath)).toEqual(['/w/a.md']);
    recover();
    await vi.advanceTimersByTimeAsync(WATCH_RETRY_MS - 100);
    expect((await index.markdownFiles('/w')).map((f) => f.absPath)).toEqual(['/w/a.md']);
    expect(scanFiles).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    // 到期后的这一次仍立即拿到旧结果(不等全量扫描),同时后台重扫;重扫落定后的使用拿到完整列表
    expect((await index.markdownFiles('/w')).map((f) => f.absPath)).toEqual(['/w/a.md']);
    expect(scanFiles).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    expect((await index.markdownFiles('/w')).map((f) => f.absPath)).toEqual(['/w/a.md', '/w/notes/b.md', '/w/notes/c.md']);
    expect(scanFiles).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(WATCH_RETRY_MS * 3);
    await index.markdownFiles('/w');
    expect(scanFiles).toHaveBeenCalledTimes(2);
    index.dispose();
  });
});
