// 链接(及任何打开入口)写的大小写与磁盘上的不同(macOS 默认大小写不敏感):打开的是已开着的那个标签 / 以磁盘上的拼写开新标签,
// 不按两种拼写开成两个标签(各自编辑保存互相覆盖)。VSCode uriIdentityService(磁盘文件系统只有 Linux 区分大小写)。工作区根之下保留
// 根的写法;已开标签的拼写与磁盘不同(外部只改大小写)时按 dev + ino 确认同一文件后复用。见同目录 README。
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ reveal: vi.fn(async () => ({ ok: true, lineApplied: true })) }));
vi.mock('@/plugins/co-app', () => ({ openFileInEditor: h.reveal }));
// 打开后聚焦编辑器(下一帧)与本规范无关;node 环境没有 requestAnimationFrame
vi.mock('@/panels/Editor/editor-focus-registry', () => ({
  captureEditorFocusIntent: () => ({ focus: vi.fn(), shouldFocus: () => true, activateWindow: vi.fn() }),
}));
import { pathOnDisk } from '../../../electron/main/ipc/fs/path-on-disk';
import { readFileHandler, statHandler } from '../../../electron/main/ipc/fs.ipc';
import { toFsReadFileResult, toFsStatResult } from '../../../electron/shared/fs-channels';
import { openFileByPath, type EditorFileDeps } from '@/panels/Editor/editor-file-actions';
import { readEditorFile } from '@/panels/Editor/editor-image';
import { followMarkdownFileLink } from '@/panels/Editor/markdown-link-follow';
import { createTab, useEditorStore } from '@/stores/editor.store';

describe('磁盘上的拼写(main fs:read-file 的 pathOnDisk)', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await realpath(await mkdtemp(path.join(tmpdir(), 'ui262-case-')));
    await mkdir(path.join(dir, 'Projects', 'Notes'), { recursive: true });
    await writeFile(path.join(dir, 'Projects', 'Notes', 'alpha.md'), '# A\n');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  // 只在 macOS 且临时目录所在卷大小写不敏感时有意义(其它平台原样返回,见下一条)
  const insensitive = (): boolean => existsSync(path.join(dir, 'PROJECTS'));

  it.runIf(process.platform === 'darwin')('大小写不同 → 每一段换成磁盘上的名字;已是磁盘拼写 / 不存在 → 原样', async () => {
    if (!insensitive()) return;
    const typed = path.join(dir, 'projects', 'NOTES', 'ALPHA.md');
    expect(await pathOnDisk(typed)).toBe(path.join(dir, 'Projects', 'Notes', 'alpha.md'));
    const exact = path.join(dir, 'Projects', 'Notes', 'alpha.md');
    expect(await pathOnDisk(exact)).toBe(exact);
    const missing = path.join(dir, 'projects', 'nope.md');
    expect(await pathOnDisk(missing)).toBe(missing);
  });

  it.runIf(process.platform === 'darwin')('途经符号链接的目录 → 保留链接名(不解开),其余段照样换成磁盘拼写', async () => {
    if (!insensitive()) return;
    await symlink(path.join(dir, 'Projects'), path.join(dir, 'Link'));
    expect(await pathOnDisk(path.join(dir, 'link', 'notes', 'Alpha.md'))).toBe(path.join(dir, 'Link', 'Notes', 'alpha.md'));
  });

  it.runIf(process.platform === 'darwin')('readFileHandler 随内容带 pathOnDisk(只在与打开拼写不同时)', async () => {
    if (!insensitive()) return;
    const r = await readFileHandler({ path: path.join(dir, 'projects', 'notes', 'ALPHA.md') });
    expect(r).toEqual({ content: '# A\n', pathOnDisk: path.join(dir, 'Projects', 'Notes', 'alpha.md') });
    expect(await readFileHandler({ path: path.join(dir, 'Projects', 'Notes', 'alpha.md') })).toEqual({ content: '# A\n' });
  });

  // 第八十四轮审计 A 组:工作区根的写法与磁盘不同(以 `.../projects` 打开、磁盘上是 `Projects`)时根也被换成磁盘拼写,资源管理器
  // (按根的写法给路径)改名后标签对不上、变成「已删除」
  it.runIf(process.platform === 'darwin')('工作区根之下:保留根的写法,只改写根以下的段;根外 / 不给根 → 整条按磁盘拼写', async () => {
    if (!insensitive()) return;
    const root = path.join(dir, 'projects');
    const typed = path.join(dir, 'PROJECTS', 'notes', 'ALPHA.md');
    expect(await pathOnDisk(typed, root)).toBe(path.join(dir, 'projects', 'Notes', 'alpha.md'));
    // 资源管理器给的路径(根的写法 + 磁盘上的名字)原样
    const explorer = path.join(dir, 'projects', 'Notes', 'alpha.md');
    expect(await pathOnDisk(explorer, root)).toBe(explorer);
    expect(await pathOnDisk(typed)).toBe(path.join(dir, 'Projects', 'Notes', 'alpha.md'));
    expect(await pathOnDisk(typed, path.join(dir, 'other'))).toBe(path.join(dir, 'Projects', 'Notes', 'alpha.md'));
    expect(await readFileHandler({ path: typed }, root)).toEqual({ content: '# A\n', pathOnDisk: explorer });
    expect(await readFileHandler({ path: explorer }, root)).toEqual({ content: '# A\n' });
  });

  // 位图 tab 读盘只 stat:fs:stat 同样带 pathOnDisk,readEditorFile 原样交给打开入口(否则 PIC.PNG 与 pic.png 开成两个 tab)
  it.runIf(process.platform === 'darwin')('statHandler 带 pathOnDisk(只在与打开拼写不同时;noFollow 不带),位图读盘把它交给打开入口', async () => {
    if (!insensitive()) return;
    const exact = path.join(dir, 'Projects', 'Notes', 'alpha.md');
    const typed = path.join(dir, 'projects', 'notes', 'ALPHA.md');
    expect((await statHandler({ path: typed })).pathOnDisk).toBe(exact);
    expect((await statHandler({ path: exact })).pathOnDisk).toBeUndefined();
    expect((await statHandler({ path: typed, noFollow: true })).pathOnDisk).toBeUndefined();
    expect((await statHandler({ path: typed }, path.join(dir, 'projects'))).pathOnDisk).toBe(path.join(dir, 'projects', 'Notes', 'alpha.md'));
    const fsApi = {
      readFile: vi.fn(),
      stat: async (p: string) => toFsStatResult({ ok: true, data: await statHandler({ path: p }) }),
    };
    expect(await readEditorFile(fsApi, typed, undefined, true)).toMatchObject({ ok: true, pathOnDisk: exact });
    expect(await readEditorFile(fsApi, exact, undefined, true)).not.toHaveProperty('pathOnDisk');
  });

  it('preload 映射:fs:stat 的 pathOnDisk 非字符串 / 空 → 丢弃', () => {
    const st = { mtimeMs: 1, size: 2, ino: 3 };
    expect(toFsStatResult({ ok: true, data: { ...st, pathOnDisk: '/a/B.png' } })).toEqual({ ok: true, data: { ...st, pathOnDisk: '/a/B.png' } });
    for (const bad of [42, '']) expect(toFsStatResult({ ok: true, data: { ...st, pathOnDisk: bad } })).toEqual({ ok: true, data: st });
  });

  it.runIf(process.platform !== 'darwin')('macOS 以外原样(Linux 区分大小写;Windows 的路径比较本就忽略大小写)', async () => {
    const p = path.join(dir, 'projects', 'ALPHA.md');
    expect(await pathOnDisk(p)).toBe(p);
  });

  it('fs:stat 带 dev(与 ino 一起判同一文件);preload 映射保留合规的 dev,畸形的丢弃', async () => {
    const st = await statHandler({ path: path.join(dir, 'Projects', 'Notes', 'alpha.md') });
    expect(typeof st.dev).toBe('number');
    expect(toFsStatResult({ ok: true, data: { mtimeMs: 1, size: 2, ino: 3, dev: 4 } })).toEqual({ ok: true, data: { mtimeMs: 1, size: 2, ino: 3, dev: 4 } });
    expect(toFsStatResult({ ok: true, data: { mtimeMs: 1, size: 2, ino: 3, dev: -1 } })).toEqual({ ok: true, data: { mtimeMs: 1, size: 2, ino: 3 } });
  });

  it('preload 映射:pathOnDisk 非字符串 / 空 / 超长 → 丢弃', () => {
    const base = { ok: true as const, data: { content: 'x' } };
    expect(toFsReadFileResult({ ...base, data: { content: 'x', pathOnDisk: '/a/B.md' } }, 100)).toEqual({ ok: true, data: 'x', pathOnDisk: '/a/B.md' });
    for (const bad of [42, '', 'x'.repeat(101)]) {
      expect(toFsReadFileResult({ ...base, data: { content: 'x', pathOnDisk: bad as string } }, 100)).toEqual({ ok: true, data: 'x' });
    }
  });
});

describe('打开文件的公共入口(openFileByPath)按磁盘上的拼写判重 / 建标签', () => {
  /** 磁盘替身:大小写不敏感,磁盘上的拼写 = files 里的写法。 */
  const disk = (files: readonly string[]): EditorFileDeps => ({
    fs: {
      readFile: vi.fn(async (p: string) => {
        const hit = files.find((f) => f.toLowerCase() === p.toLowerCase());
        if (hit === undefined) return { ok: false as const, code: 'FS_NOT_FOUND', message: 'nope' };
        return hit === p ? { ok: true as const, data: `body of ${hit}` } : { ok: true as const, data: `body of ${hit}`, pathOnDisk: hit };
      }),
      writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
    },
  });

  beforeEach(() => {
    useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
  });

  it('已开着 alpha.md,按 ALPHA.md 打开 → 切到那个标签,不新开;结果的 path 是那个标签的路径', async () => {
    const deps = disk(['/v/projects/alpha.md', '/v/index.md']);
    useEditorStore.getState().openTab(createTab('/v/projects/alpha.md', 'mine (unsaved)'));
    useEditorStore.getState().openTab(createTab('/v/index.md', 'i'));
    const r = await openFileByPath('/v/projects/ALPHA.md', deps);
    expect(r).toEqual({ ok: true, data: undefined, path: '/v/projects/alpha.md' });
    const { tabs, activeTabId } = useEditorStore.getState();
    expect(tabs.map((t) => t.filePath)).toEqual(['/v/projects/alpha.md', '/v/index.md']);
    expect(activeTabId).toBe('/v/projects/alpha.md');
    expect(tabs[0]!.content).toBe('mine (unsaved)'); // 不被重读的内容覆盖
  });

  it('没开过 → 新标签用磁盘上的拼写(资源管理器 / 标签名 / 之后的保存都按它)', async () => {
    const deps = disk(['/v/Notes/NOTE-001.md']);
    const r = await openFileByPath('/v/notes/note-001.md', deps);
    expect(r).toEqual({ ok: true, data: undefined, path: '/v/Notes/NOTE-001.md' });
    expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual(['/v/Notes/NOTE-001.md']);
  });

  it('点链接 [K](projects/ALPHA.md#a):打开已开的 alpha.md 并在它里面找片段', async () => {
    const deps = disk(['/v/projects/alpha.md', '/v/index.md']);
    useEditorStore.getState().openTab(createTab('/v/projects/alpha.md', '# Alpha\n\n## A\n'));
    useEditorStore.getState().openTab(createTab('/v/index.md', '[K](projects/ALPHA.md#a)'));
    expect(await followMarkdownFileLink({ absPath: '/v/projects/ALPHA.md', fragment: 'a' }, '/v/index.md', (p) => openFileByPath(p, deps))).toBe(true);
    expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual(['/v/projects/alpha.md', '/v/index.md']);
    expect(useEditorStore.getState().activeTabId).toBe('/v/projects/alpha.md');
    // 片段在已开标签的内容里找到(第 3 行),按它的路径定位
    expect(h.reveal).toHaveBeenCalledWith('/v/projects/alpha.md', { line: 3 }, undefined, expect.anything());
  });

  // 第八十四轮审计 A 组:已开 a.txt(有未保存修改),外部只改大小写成 A.txt,再按磁盘拼写 A.txt 打开 → 此前开出第二个标签
  describe('已开标签的拼写与磁盘上的不同(外部只改了大小写)', () => {
    /**
     * 磁盘替身:files = 磁盘上的拼写;sensitive = 区分大小写的卷(只差大小写是两个文件)。stat 给 dev + ino(links:互为硬链接、
     * 同一 ino 的拼写组);listDir 列出磁盘上的拼写。
     */
    const volume = (files: readonly string[], sensitive: boolean, links: readonly (readonly string[])[] = []): EditorFileDeps => {
      const find = (p: string) => (sensitive ? files.indexOf(p) : files.findIndex((f) => f.toLowerCase() === p.toLowerCase()));
      const inoOf = (i: number) => {
        const group = links.findIndex((g) => g.includes(files[i]!));
        return group < 0 ? 100 + i : 1000 + group;
      };
      return {
        fs: {
          readFile: vi.fn(async (p: string) => {
            const i = find(p);
            if (i < 0) return { ok: false as const, code: 'FS_NOT_FOUND', message: 'nope' };
            return files[i] === p ? { ok: true as const, data: `disk ${files[i]}` } : { ok: true as const, data: `disk ${files[i]}`, pathOnDisk: files[i]! };
          }),
          writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
          stat: vi.fn(async (p: string) => {
            const i = find(p);
            return i < 0 ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'nope' } : { ok: true as const, data: { mtimeMs: 1, size: 1, ino: inoOf(i), dev: 7 } };
          }),
          listDir: vi.fn(async (d: string) => {
            const prefix = `${d}/`;
            const under = (f: string) => (sensitive ? f.startsWith(prefix) : f.toLowerCase().startsWith(prefix.toLowerCase()));
            const names = new Set(files.filter(under).map((f) => f.slice(prefix.length).split('/')[0]!));
            return { ok: true as const, data: [...names].map((name) => ({ path: d + '/' + name, name, isDirectory: false })) };
          }),
        },
      };
    };
    beforeEach(() => {
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('同一文件(dev + ino 相同)→ 复用该标签,路径改成磁盘上的拼写,未保存的修改保留,不多开', async () => {
      const deps = volume(['/v/A.txt', '/v/b.txt'], false);
      const dirty = { ...createTab('/v/a.txt', 'disk'), content: 'mine (unsaved)', dirty: true };
      useEditorStore.getState().openTab(dirty);
      useEditorStore.getState().openTab(createTab('/v/b.txt', 'b'));
      const r = await openFileByPath('/v/A.txt', deps);
      expect(r).toEqual({ ok: true, data: undefined, path: '/v/A.txt' });
      const { tabs, activeTabId } = useEditorStore.getState();
      expect(tabs.map((t) => t.filePath)).toEqual(['/v/A.txt', '/v/b.txt']);
      expect(activeTabId).toBe('/v/A.txt');
      expect(tabs[0]!.content).toBe('mine (unsaved)');
      expect(tabs[0]!.dirty).toBe(true);
    });

    it('问主进程是否同一文件的期间切换了工作区(已开标签被关)→ 不在新工作区里建出旧根文件的标签(边界审计第 118 轮)', async () => {
      const { useWorkspaceStore } = await import('../../stores/workspace.store');
      const before = useWorkspaceStore.getState().root;
      try {
        useWorkspaceStore.getState().setRoot('/v');
        const deps = volume(['/v/A.txt'], false);
        useEditorStore.getState().openTab(createTab('/v/a.txt', 'disk'));
        const stat = deps.fs.stat as unknown as ReturnType<typeof vi.fn>;
        const real = stat.getMockImplementation() as (p: string) => Promise<unknown>;
        let release: () => void = () => {};
        stat.mockImplementationOnce(async (p: string) => {
          await new Promise<void>((resolve) => (release = resolve));
          return real(p);
        });
        const opening = openFileByPath('/v/A.txt', deps);
        await vi.waitFor(() => expect(stat).toHaveBeenCalled());
        useWorkspaceStore.getState().setRoot('/other');
        expect(useEditorStore.getState().tabs).toEqual([]);
        release();
        expect((await opening).ok).toBe(true);
        expect(useEditorStore.getState().tabs).toEqual([]);
      } finally {
        useWorkspaceStore.getState().setRoot(before);
      }
    });

    it('区分大小写的卷上 a.txt 与 A.txt 是两个文件(ino 不同)→ 各开各的', async () => {
      const deps = volume(['/v/a.txt', '/v/A.txt'], true);
      useEditorStore.getState().openTab(createTab('/v/a.txt', 'disk /v/a.txt'));
      const r = await openFileByPath('/v/A.txt', deps);
      expect(r).toEqual({ ok: true, data: undefined, path: '/v/A.txt' });
      expect(useEditorStore.getState().tabs.map((t) => [t.filePath, t.content])).toEqual([
        ['/v/a.txt', 'disk /v/a.txt'],
        ['/v/A.txt', 'disk /v/A.txt'],
      ]);
    });

    // 第八十五轮审计 A 组:区分大小写的卷上 a.txt 与 A.txt 互为硬链接(dev + ino 相同)→ 此前合并成一个标签来回改名
    it('区分大小写的卷上 a.txt 与 A.txt 互为硬链接(dev + ino 相同,两种拼写都在)→ 仍各开各的(VSCode 按路径区分资源)', async () => {
      const deps = volume(['/v/a.txt', '/v/A.txt'], true, [['/v/a.txt', '/v/A.txt']]);
      useEditorStore.getState().openTab({ ...createTab('/v/a.txt', 'disk'), content: 'mine (unsaved)', dirty: true });
      const r = await openFileByPath('/v/A.txt', deps);
      expect(r).toEqual({ ok: true, data: undefined, path: '/v/A.txt' });
      expect(useEditorStore.getState().tabs.map((t) => [t.filePath, t.content])).toEqual([
        ['/v/a.txt', 'mine (unsaved)'],
        ['/v/A.txt', 'disk /v/A.txt'],
      ]);
      await openFileByPath('/v/a.txt', deps);
      expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual(['/v/a.txt', '/v/A.txt']);
    });

    it('外部只改了目录的大小写(/v/dir → /v/Dir)→ 同样复用(按与磁盘拼写不同的每一段确认旧拼写已不在)', async () => {
      const deps = volume(['/v/Dir/a.txt'], false);
      useEditorStore.getState().openTab(createTab('/v/dir/a.txt', 'disk'));
      const r = await openFileByPath('/v/Dir/a.txt', deps);
      expect(r).toEqual({ ok: true, data: undefined, path: '/v/Dir/a.txt' });
      expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual(['/v/Dir/a.txt']);
    });

    it('没有 stat / listDir(无法确认)或 macOS 以外 → 不合并', async () => {
      const deps = volume(['/v/A.txt'], false);
      const { stat: _s, ...noStat } = deps.fs;
      useEditorStore.getState().openTab(createTab('/v/a.txt', 'old'));
      await openFileByPath('/v/A.txt', { fs: noStat });
      expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual(['/v/a.txt', '/v/A.txt']);
      useEditorStore.setState({ tabs: [], activeTabId: null });
      const { listDir: _l, ...noList } = deps.fs;
      useEditorStore.getState().openTab(createTab('/v/a.txt', 'old'));
      await openFileByPath('/v/A.txt', { fs: noList });
      expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual(['/v/a.txt', '/v/A.txt']);
      useEditorStore.setState({ tabs: [], activeTabId: null });
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64');
      useEditorStore.getState().openTab(createTab('/v/a.txt', 'old'));
      await openFileByPath('/v/A.txt', deps);
      expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual(['/v/a.txt', '/v/A.txt']);
    });
  });

  it('[K](Notes/NOTE-001) 省略 .md 且大小写不同 → 补 .md 后同样复用已开标签', async () => {
    const deps = disk(['/v/notes/note-001.md', '/v/index.md']);
    useEditorStore.getState().openTab(createTab('/v/notes/note-001.md', 'n'));
    useEditorStore.getState().openTab(createTab('/v/index.md', 'i'));
    await followMarkdownFileLink({ absPath: '/v/Notes/NOTE-001' }, '/v/index.md', (p) => openFileByPath(p, deps));
    expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual(['/v/notes/note-001.md', '/v/index.md']);
    expect(useEditorStore.getState().activeTabId).toBe('/v/notes/note-001.md');
  });
});
