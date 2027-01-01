// BDD: markdown-workspace-index —— 文件列表缓存 / 文档解析缓存 / 已打开标签 / 失效(dir-changed、watch-lost)/ 切换工作区 / 有界并发。
// 依赖全部注入(内存文件系统)。见同目录 README。
import { describe, expect, it, vi } from 'vitest';
import {
  createMarkdownWorkspaceIndex,
  markdownDocumentFacts,
  MAX_DOCUMENT_CHARS,
  READ_CONCURRENCY,
  WATCH_RETRY_MS,
  type MarkdownIndexDeps,
} from '@/panels/Editor/markdown-workspace-index';
import type { FsScanFilesData } from '../../../electron/shared/fs-entry';

function setup(initial: Record<string, string>) {
  const disk = new Map(Object.entries(initial));
  const open = new Map<string, string>();
  let changed: ((dir: string, files?: readonly string[], changeOnly?: boolean) => void) | null = null;
  let lost: ((path: string) => void) | null = null;
  let inFlight = 0;
  let maxInFlight = 0;
  let ignore = true;
  let root: string | null = '/w';
  let rootChanged: ((r: string | null) => void) | null = null;
  const deps: MarkdownIndexDeps = {
    scanFiles: vi.fn(async (root: string) => {
      const entries = [...disk.keys()]
        .filter((p) => p.startsWith(`${root}/`))
        .map((path) => ({ path, name: path.slice(path.lastIndexOf('/') + 1), isDirectory: false }));
      return { ok: true as const, data: { entries, skippedDirs: 0 } as unknown as FsScanFilesData };
    }),
    readFile: vi.fn(async (p: string) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight -= 1;
      const c = disk.get(p);
      return c === undefined ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'x' } : { ok: true as const, data: c };
    }),
    watchDir: vi.fn(async () => ({ ok: true })),
    unwatchDir: vi.fn(async () => undefined),
    onDirChanged: (cb) => {
      changed = cb;
      return () => {
        changed = null;
      };
    },
    onWatchLost: (cb) => {
      lost = cb;
      return () => {
        lost = null;
      };
    },
    openContent: (p) => open.get(p),
    useIgnoreFiles: () => ignore,
    currentRoot: () => root,
    onRootChange: (cb) => {
      rootChanged = cb;
      return () => {
        rootChanged = null;
      };
    },
  };
  const index = createMarkdownWorkspaceIndex(deps);
  return {
    disk,
    open,
    deps,
    index,
    fireChanged: (dir: string, files?: readonly string[], changeOnly?: boolean) => changed?.(dir, files, changeOnly),
    fireLost: (p: string) => lost?.(p),
    setIgnore: (v: boolean) => {
      ignore = v;
    },
    maxInFlight: () => maxInFlight,
    setRoot: (r: string | null) => {
      root = r;
      rootChanged?.(r);
    },
  };
}

const titles = (f: { headings: readonly { text: string }[] } | null | undefined) => f?.headings.map((h) => h.text);

describe('解析', () => {
  it('标题与链接一次解析得到(代码块里的不算;引用定义 / 图片 / 尖括号目标)', () => {
    const f = markdownDocumentFacts(
      '---\ntitle: x\n---\n# A\n\n[n](notes/a.md#t) ![i](<pic 1.png>)\n\n```\n[no](x.md)\n# no\n```\n\n[d]: ./d.md\n## B\n',
    );
    expect(titles(f)).toEqual(['A', 'B']);
    expect(f.links.map((l) => [l.href, l.kind, l.line, l.column])).toEqual([
      ['notes/a.md#t', 'link', 6, 5],
      ['pic 1.png', 'image', 6, 25],
      ['./d.md', 'definition', 13, 6],
    ]);
    expect(f.links[0]!.preview).toBe('[n](notes/a.md#t) ![i](<pic 1.png>)');
  });
  it('超大文档不解析', () => {
    expect(markdownDocumentFacts(`# A\n${'x'.repeat(MAX_DOCUMENT_CHARS)}`).headings).toEqual([]);
  });
});

describe('缓存与失效', () => {
  it('文件列表扫一次后缓存;useIgnoreFiles 变了重扫;新建 / 删除事件后重扫,仅内容变化不重扫', async () => {
    const t = setup({ '/w/a.md': '# A', '/w/b.txt': 'b' });
    expect((await t.index.markdownFiles('/w')).map((f) => f.absPath)).toEqual(['/w/a.md']);
    await t.index.files('/w');
    expect(t.deps.scanFiles).toHaveBeenCalledTimes(1);
    expect(t.deps.scanFiles).toHaveBeenLastCalledWith('/w', expect.objectContaining({ useIgnoreFiles: true }));
    t.setIgnore(false);
    await t.index.files('/w');
    expect(t.deps.scanFiles).toHaveBeenCalledTimes(2);
    t.fireChanged('/w', ['a.md'], true);
    await t.index.files('/w');
    expect(t.deps.scanFiles).toHaveBeenCalledTimes(2);
    t.disk.set('/w/c.md', '# C');
    t.fireChanged('/w', ['c.md'], false);
    expect((await t.index.markdownFiles('/w')).map((f) => f.absPath)).toEqual(['/w/a.md', '/w/c.md']);
    expect(t.deps.scanFiles).toHaveBeenCalledTimes(3);
  });

  it('文档读一次后缓存;该文件变化 → 重读;别的文件变化不影响;读失败不缓存', async () => {
    const t = setup({ '/w/a.md': '# A', '/w/sub/b.md': '# B' });
    expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['A']);
    await t.index.facts('/w', '/w/a.md');
    expect(t.deps.readFile).toHaveBeenCalledTimes(1);
    t.disk.set('/w/a.md', '# A2');
    t.fireChanged('/w/sub', ['b.md'], true);
    expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['A']);
    t.fireChanged('/w', ['a.md'], true);
    expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['A2']);
    expect(await t.index.facts('/w', '/w/missing.md')).toBeNull();
    t.disk.set('/w/missing.md', '# M');
    expect(titles(await t.index.facts('/w', '/w/missing.md'))).toEqual(['M']);
  });

  it('不带文件名的事件 → 整个目录作废;文件夹改名 / 删除 → 其下文件作废;工作区外的事件忽略', async () => {
    const t = setup({ '/w/sub/a.md': '# A', '/w/sub/deep/b.md': '# B', '/w/c.md': '# C' });
    await t.index.factsOf('/w', ['/w/sub/a.md', '/w/sub/deep/b.md', '/w/c.md']);
    expect(t.deps.readFile).toHaveBeenCalledTimes(3);
    t.fireChanged('/other', undefined, true);
    await t.index.factsOf('/w', ['/w/sub/a.md', '/w/sub/deep/b.md', '/w/c.md']);
    expect(t.deps.readFile).toHaveBeenCalledTimes(3);
    t.fireChanged('/w/sub', undefined, true);
    await t.index.factsOf('/w', ['/w/sub/a.md', '/w/sub/deep/b.md', '/w/c.md']);
    expect(t.deps.readFile).toHaveBeenCalledTimes(5);
    t.fireChanged('/w', ['sub'], false);
    await t.index.factsOf('/w', ['/w/sub/a.md', '/w/sub/deep/b.md', '/w/c.md']);
    expect(t.deps.readFile).toHaveBeenCalledTimes(7);
  });

  // 边界审计第 104 轮:watcher 申请失败时此前缓存照留,之后没有任何事件能让它失效
  it('watcher 申请在途时收到 watch-lost:迟到的成功是多出来的引用 → 释放;换文件夹后净引用为 0(边界审计第 121 轮)', async () => {
    const t = setup({ '/w/a.md': '# A' });
    const settle: Array<(v: { ok: boolean }) => void> = [];
    (t.deps.watchDir as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise((r) => settle.push(r)));
    await t.index.files('/w');
    t.fireLost('/w');
    await t.index.files('/w'); // 重新申请(第二次在途)
    expect(t.deps.watchDir).toHaveBeenCalledTimes(2);
    settle[0]!({ ok: true });
    settle[1]!({ ok: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(t.deps.unwatchDir).toHaveBeenCalledTimes(1);
    t.setRoot('/v');
    expect(t.deps.unwatchDir).toHaveBeenCalledTimes(2);
  });

  it('watcher 申请在途时换文件夹:等应答 —— 成功退一次、失败不退(不减掉同窗别处对同一根的引用;边界审计第 122 轮)', async () => {
    for (const ok of [true, false]) {
      const t = setup({ '/w/a.md': '# A' });
      let settle: (v: { ok: boolean }) => void = () => {};
      (t.deps.watchDir as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise((r) => (settle = r)));
      await t.index.files('/w');
      t.setRoot('/v');
      expect(t.deps.unwatchDir).not.toHaveBeenCalled();
      settle({ ok });
      await Promise.resolve();
      await Promise.resolve();
      expect(t.deps.unwatchDir).toHaveBeenCalledTimes(ok ? 1 : 0);
    }
  });

  it('释放 watcher 时带回申请应答里的代际(第 123 轮)', async () => {
    const t = setup({ '/w/a.md': '# A' });
    (t.deps.watchDir as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, data: { epoch: 5 } });
    await t.index.files('/w');
    await Promise.resolve();
    t.setRoot('/v');
    expect(t.deps.unwatchDir).toHaveBeenCalledWith('/w', 5);
  });

  it('watcher 申请失败 → 缓存只再用 WATCH_RETRY_MS:之后的使用重读并重新申请(期间不逐次重扫)', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const t = setup({ '/w/a.md': '# A' });
      vi.mocked(t.deps.watchDir).mockResolvedValue({ ok: false } as never);
      expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['A']);
      await Promise.resolve();
      t.disk.set('/w/a.md', '# A2');
      // 退避期内:沿用缓存,不重新申请
      now.mockReturnValue(1000 + WATCH_RETRY_MS - 1);
      expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['A']);
      expect(t.deps.watchDir).toHaveBeenCalledTimes(1);
      now.mockReturnValue(1000 + WATCH_RETRY_MS);
      expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['A2']);
      expect(t.deps.watchDir).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it('watch-lost → 全部作废,下次使用重新申请 watcher', async () => {
    const t = setup({ '/w/a.md': '# A' });
    await t.index.facts('/w', '/w/a.md');
    expect(t.deps.watchDir).toHaveBeenCalledTimes(1);
    t.fireLost('/w');
    t.disk.set('/w/a.md', '# A2');
    expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['A2']);
    expect(t.deps.watchDir).toHaveBeenCalledTimes(2);
  });

  it('已打开的标签用编辑器内容(不读盘、不缓存)', async () => {
    const t = setup({ '/w/a.md': '# Disk' });
    t.open.set('/w/a.md', '# Unsaved');
    expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['Unsaved']);
    expect(t.deps.readFile).not.toHaveBeenCalled();
    t.open.delete('/w/a.md');
    expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['Disk']);
  });

  it('切换工作区:当即丢弃旧缓存、释放旧根 watcher(不等下次使用);迟到的旧根请求不再申请 watcher、不缓存', async () => {
    const t = setup({ '/w/a.md': '# A', '/v/b.md': '# B' });
    await t.index.facts('/w', '/w/a.md');
    expect(t.deps.watchDir).toHaveBeenCalledWith('/w');
    t.setRoot('/v');
    expect(t.deps.unwatchDir).toHaveBeenCalledWith('/w');
    await t.index.facts('/v', '/v/b.md');
    expect(t.deps.watchDir).toHaveBeenLastCalledWith('/v');
    // 切换前发起、迟到的旧根请求:照常给结果,但不再为旧根申请 watcher,也不缓存
    expect(titles(await t.index.facts('/w', '/w/a.md'))).toEqual(['A']);
    await t.index.facts('/w', '/w/a.md');
    expect(t.deps.watchDir).toHaveBeenCalledTimes(2);
    expect(t.deps.readFile).toHaveBeenCalledTimes(4);
    // /v 的缓存不受影响
    await t.index.facts('/v', '/v/b.md');
    expect(t.deps.readFile).toHaveBeenCalledTimes(4);
  });

  it('关闭文件夹:当即释放 watcher;每个 watch 都有对应的 unwatch;dispose 后不再响应根变化', async () => {
    const t = setup({ '/w/a.md': '# A' });
    await t.index.files('/w');
    t.setRoot(null);
    const watched = vi.mocked(t.deps.watchDir).mock.calls.map(([p]) => p);
    const unwatched = vi.mocked(t.deps.unwatchDir).mock.calls.map(([p]) => p);
    expect(watched).toEqual(['/w']);
    expect(unwatched).toEqual(['/w']);
    t.setRoot('/w');
    await t.index.files('/w');
    t.index.dispose();
    t.setRoot('/v');
    expect(vi.mocked(t.deps.unwatchDir).mock.calls.map(([p]) => p)).toEqual(['/w', '/w']);
  });

  it('批量读取有界并发,结果按输入顺序', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 40; i++) files[`/w/n${i}.md`] = `# N${i}`;
    const t = setup(files);
    const paths = Object.keys(files).reverse();
    const progress: number[] = [];
    const out = await t.index.factsOf('/w', paths, (done) => progress.push(done));
    expect([...out.keys()]).toEqual(paths);
    expect(t.maxInFlight()).toBeLessThanOrEqual(READ_CONCURRENCY);
    expect(t.maxInFlight()).toBeGreaterThan(1);
    expect(progress.at(-1)).toBe(40);
  });
});
