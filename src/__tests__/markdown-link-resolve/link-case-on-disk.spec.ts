// 链接(及任何打开入口)写的大小写与磁盘上的不同(macOS 默认大小写不敏感):打开的是已开着的那个标签 / 以磁盘上的拼写开新标签,
// 不按两种拼写开成两个标签(各自编辑保存互相覆盖)。VSCode uriIdentityService(磁盘文件系统只有 Linux 区分大小写)。见同目录 README。
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ reveal: vi.fn(async () => ({ ok: true, lineApplied: true })) }));
vi.mock('@/plugins/co-app', () => ({ openFileInEditor: h.reveal }));
import { pathOnDisk } from '../../../electron/main/ipc/fs/path-on-disk';
import { readFileHandler } from '../../../electron/main/ipc/fs.ipc';
import { toFsReadFileResult } from '../../../electron/shared/fs-channels';
import { openFileByPath, type EditorFileDeps } from '@/panels/Editor/editor-file-actions';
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

  it.runIf(process.platform !== 'darwin')('macOS 以外原样(Linux 区分大小写;Windows 的路径比较本就忽略大小写)', async () => {
    const p = path.join(dir, 'projects', 'ALPHA.md');
    expect(await pathOnDisk(p)).toBe(p);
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
    expect(h.reveal).toHaveBeenCalledWith('/v/projects/alpha.md', { line: 3 });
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
