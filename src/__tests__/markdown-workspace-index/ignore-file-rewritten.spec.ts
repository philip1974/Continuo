// BDD: markdown-workspace-index / 已有的 .gitignore / .ignore 被原地改写(只报内容变化的事件):文件列表按新规则重扫(边界审计第 135 轮)
// 1e:忽略文件(.gitignore)首次读失败 / 随后修改 —— main 扫描(真实目录)+ Markdown 工作区索引的文件列表缓存。
import { chmod, mkdir, mkdtemp, rm, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanDir } from '../../../electron/main/ipc/fs/list-dir';
import { createMarkdownWorkspaceIndex, type MarkdownIndexDeps } from '../../panels/Editor/markdown-workspace-index';
import type { ListDirFn } from '../../plugins/quick-open/walk-files';

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'co-md-ign-')));
  await mkdir(join(root, 'drafts'));
  await mkdir(join(root, 'notes'));
  await writeFile(join(root, 'drafts', 'd.md'), '# d');
  await writeFile(join(root, 'notes', 'n.md'), '# n');
  await writeFile(join(root, 'index.md'), '# i');
});
afterEach(async () => {
  await chmod(join(root, '.gitignore'), 0o644).catch(() => {});
  await rm(root, { recursive: true, force: true });
});

const scan = async (): Promise<string[]> =>
  (await scanDir(root, { maxDepth: 64, useIgnoreFiles: true, withStats: false })).entries
    .filter((e) => !e.isDirectory)
    .map((e) => e.path.slice(root.length + 1).replaceAll('\\', '/')) // Windows 上是 \ 分隔
    .sort();

function makeIndex() {
  const dirChanged: Array<(dir: string, files?: readonly string[], changeOnly?: boolean) => void> = [];
  let scans = 0;
  const scanFiles: ListDirFn = async (p, opts) => {
    scans += 1;
    try {
      const r = await scanDir(p, { ...opts, exclude: opts?.exclude ? [...opts.exclude] : undefined } as Parameters<typeof scanDir>[1]);
      return { ok: true, data: { entries: r.entries, skippedDirs: r.skippedDirs } } as Awaited<ReturnType<ListDirFn>>;
    } catch (e) {
      return { ok: false, code: (e as { code?: string }).code ?? 'X', message: 'x' } as Awaited<ReturnType<ListDirFn>>;
    }
  };
  const deps: MarkdownIndexDeps = {
    scanFiles,
    readFile: async () => ({ ok: false, code: 'FS_NOT_FOUND', message: '' }) as Awaited<ReturnType<MarkdownIndexDeps['readFile']>>,
    watchDir: async () => ({ ok: true, data: { epoch: 1 } }),
    unwatchDir: async () => undefined,
    onDirChanged: (cb) => {
      dirChanged.push(cb);
      return () => {};
    },
    onWatchLost: () => () => {},
    openContent: () => undefined,
    useIgnoreFiles: () => true,
    currentRoot: () => root,
    onRootChange: () => () => {},
  };
  const index = createMarkdownWorkspaceIndex(deps);
  const md = async (): Promise<string[]> => (await index.markdownFiles(root)).map((f) => f.relPath.replaceAll('\\', '/')).sort();
  return { index, md, fire: (dir: string, files?: readonly string[], changeOnly?: boolean) => dirChanged.forEach((cb) => cb(dir, files, changeOnly)), scans: () => scans };
}

describe('1e main 扫描:忽略文件每次重读(无缓存)', () => {
  // Windows 上 chmod 000 不挡读取(只管只读属性)
  it.skipIf(process.platform === 'win32')('.gitignore 首次读不了(000)→ 当无规则;恢复可读后下一次扫描即遵从', async () => {
    await writeFile(join(root, '.gitignore'), 'drafts/\n');
    await chmod(join(root, '.gitignore'), 0o000);
    expect(await scan()).toContain('drafts/d.md');
    await chmod(join(root, '.gitignore'), 0o644);
    expect(await scan()).not.toContain('drafts/d.md');
  });
  it('.gitignore 后来出现 / 修改 / 删除 → 下一次扫描按最新规则', async () => {
    expect(await scan()).toEqual(['drafts/d.md', 'index.md', 'notes/n.md']);
    await writeFile(join(root, '.gitignore'), 'drafts/\n');
    expect(await scan()).toEqual(['.gitignore', 'index.md', 'notes/n.md']);
    await writeFile(join(root, '.gitignore'), 'notes/\n');
    expect(await scan()).toEqual(['.gitignore', 'drafts/d.md', 'index.md']);
    await rm(join(root, '.gitignore'));
    expect(await scan()).toEqual(['drafts/d.md', 'index.md', 'notes/n.md']);
  });
});

describe('1e Markdown 工作区索引:文件列表缓存与忽略文件', () => {
  it('对照:.gitignore 新建(rename 事件,非 changeOnly)→ 列表作废,按新规则', async () => {
    const x = makeIndex();
    expect(await x.md()).toEqual(['drafts/d.md', 'index.md', 'notes/n.md']);
    await writeFile(join(root, '.gitignore'), 'drafts/\n');
    x.fire(root, ['.gitignore'], false);
    expect(await x.md()).toEqual(['index.md', 'notes/n.md']);
    x.index.dispose();
  });
  it('已有的 .gitignore 被原地改写(change 事件 = changeOnly)→ 列表应按新规则重扫', async () => {
    await writeFile(join(root, '.gitignore'), '# nothing yet\n');
    const x = makeIndex();
    expect(await x.md()).toEqual(['drafts/d.md', 'index.md', 'notes/n.md']);
    await writeFile(join(root, '.gitignore'), 'drafts/\n'); // 原地写(同一 inode)
    x.fire(root, ['.gitignore'], true);
    const after = await x.md();
    expect({ after, scans: x.scans() }).toEqual({ after: ['index.md', 'notes/n.md'], scans: 2 });
    x.index.dispose();
  });
  it('子目录里的 .ignore 被原地改写(changeOnly)→ 同上', async () => {
    await writeFile(join(root, 'notes', '.ignore'), '\n');
    const x = makeIndex();
    expect(await x.md()).toContain('notes/n.md');
    await writeFile(join(root, 'notes', '.ignore'), 'n.md\n');
    x.fire(join(root, 'notes'), ['.ignore'], true);
    expect(await x.md()).not.toContain('notes/n.md');
    x.index.dispose();
  });
});
