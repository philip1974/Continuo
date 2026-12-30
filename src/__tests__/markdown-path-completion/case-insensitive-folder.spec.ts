// @vitest-environment jsdom
// BDD: markdown-path-completion / macOS(大小写不敏感的文件系统)上链接目标里的文件夹大小写与磁盘不一致(`[t](Notes/`,磁盘上是
// `notes/`)时,仍列出该文件夹下的文件 / 文件夹,`Notes/note-001.md#` 仍给该文档的标题。VSCode MdPathCompletionProvider 直接
// readDirectory / 打开解析出的路径,由文件系统按不区分大小写的规则找到同一目录;现状:目录内容只从大小写敏感比较的工作区文件列表推出,
// 列表为空、标题为 null(而这个链接本身在 macOS 上是能打开的)。(边界审计第 375 轮)
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';
import { describe, expect, it } from 'vitest';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import { markdownDocumentFacts, type MarkdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';
import { markdownPathCompletions } from '@/panels/Editor/codemirror-markdown-path-completion';

const ROOT = '/w';
const FILES: Record<string, string> = {
  '/w/index.md': '# Index\n',
  '/w/notes/note-001.md': '# Note 1\n',
};
const fileList = (): QuickOpenFile[] =>
  Object.keys(FILES).map((absPath) => {
    const relPath = absPath.slice(ROOT.length + 1);
    return { absPath, relPath, relPathLower: relPath.toLowerCase(), name: absPath.slice(absPath.lastIndexOf('/') + 1) };
  });
/** 大小写不敏感的文件系统:`/w/Notes` 与 `/w/notes` 是同一目录。 */
const DISK: Record<string, readonly { name: string; isDirectory: boolean }[]> = {
  '/w': [
    { name: 'notes', isDirectory: true },
    { name: 'index.md', isDirectory: false },
  ],
  '/w/notes': [{ name: 'note-001.md', isDirectory: false }],
};
const sources = {
  documentPath: '/w/index.md',
  root: ROOT,
  files: async () => fileList(),
  facts: async (p: string) => {
    const hit = Object.keys(FILES).find((k) => k.toLowerCase() === p.toLowerCase());
    return hit ? markdownDocumentFacts(FILES[hit]!) : null;
  },
  factsOf: async (paths: readonly string[]) => {
    const m = new Map<string, MarkdownDocumentFacts>();
    for (const p of paths) if (p in FILES) m.set(p, markdownDocumentFacts(FILES[p]!));
    return m;
  },
  readDirectory: async (dir: string) => DISK[dir.toLowerCase()] ?? null,
};

async function labelsAt(line: string): Promise<string[] | null> {
  const text = `${FILES['/w/index.md']}\n${line}`;
  const r = await markdownPathCompletions(text, text.length, sources);
  return r === null ? null : r.options.map((o) => o.displayLabel ?? o.label);
}

describe('macOS:链接里文件夹大小写与磁盘不一致', () => {
  pinNavigatorPlatform('MacIntel');

  it('`[t](Notes/` 列出 notes 文件夹里的文件', async () => {
    expect(await labelsAt('[t](notes/')).toEqual(['note-001.md']);
    expect(await labelsAt('[t](Notes/')).toEqual(['note-001.md']);
  });

  it('`[t](Notes/note-001.md#` 给该文档的标题', async () => {
    expect(await labelsAt('[t](notes/note-001.md#')).toEqual(['#note-1']);
    expect(await labelsAt('[t](Notes/note-001.md#')).toEqual(['#note-1']);
  });
});
