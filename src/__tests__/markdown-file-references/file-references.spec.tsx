// @vitest-environment jsdom
// BDD: markdown-file-references —— 算作引用的链接形态 / 结果列表(扫描中、结果、无结果、关掉后迟到的结果)/ 入口(资源管理器、编辑器 tab、
// 命令面板)。工作区索引换成内存替身。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({
  docs: {} as Record<string, string>,
  gate: null as Promise<void> | null,
  info: vi.fn(),
  error: vi.fn(),
  open: vi.fn(async () => ({ ok: true as const })),
}));
vi.mock('@/panels/Editor/markdown-workspace-index', async (orig) => {
  const real = await orig<typeof import('@/panels/Editor/markdown-workspace-index')>();
  const index = {
    markdownFiles: async () =>
      Object.keys(h.docs).map((absPath) => ({ absPath, relPath: absPath, relPathLower: absPath, name: absPath })),
    factsOf: async (_root: string, paths: readonly string[]) => {
      if (h.gate) await h.gate;
      return new Map(paths.map((p) => [p, real.markdownDocumentFacts(h.docs[p]!)]));
    },
  };
  return { ...real, markdownWorkspaceIndex: () => index };
});
vi.mock('@/notifications/notify', async (orig) => ({
  ...(await orig<typeof import('@/notifications/notify')>()),
  notify: { info: h.info, error: h.error, warn: vi.fn(), success: vi.fn() },
}));
vi.mock('@/plugins/co-app', async (orig) => ({
  ...(await orig<typeof import('@/plugins/co-app')>()),
  openFileInEditor: h.open,
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { fileReferencesIn, findFileReferences, supportsFileReferences } from '@/panels/Editor/markdown-file-references';
import { markdownDocumentFacts } from '@/panels/Editor/markdown-workspace-index';
import { useDefinitionPickerStore } from '@/plugins/definition-picker/store';
import { DefinitionPickerModal } from '@/plugins/definition-picker/DefinitionPickerModal';
import { ContextMenu, type ContextMenuActions } from '@/panels/Explorer/ContextMenu';
import { editorCommandSpecs, FIND_ALL_FILE_REFERENCES_COMMAND_ID } from '@/panels/Editor/editor-commands';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useEditorStore, createTab } from '@/stores/editor.store';
import { setLocale } from '@/i18n';
import { FILE_NAME_TEXT_CLASS } from '@/lib/untrusted-text';
import type { FileEntry } from '@/lib/fs/types';

// 审计夹具的缩小版(笔记库:相对 / 编码 / 尖括号 / 根相对 / 省略扩展名 / 锚点 / 图片 / 引用定义)
const DOCS: Record<string, string> = {
  '/w/index.md': [
    '# 索引',
    '- [项目 Alpha](projects/alpha.md)', // 2
    '- [Alpha 的里程碑](projects/alpha.md#里程碑-2026)', // 3
    '- [空格文件](<with space/my note.md>)', // 4
    '- [空格文件编码](with%20space/my%20note.md#section-two)', // 5
    '- [无扩展名](notes/note-001)', // 6
    '- [根相对](/projects/beta.md)', // 7
    '- [本文锚点](#待办)', // 8
    '![图](attachments/img-01.png)', // 9
    '`[代码](projects/alpha.md)`', // 10
    '```', // 11
    '[代码块](projects/alpha.md)', // 12
    '```', // 13
    '[外链](https://example.com/projects/alpha.md)', // 14
    '', // 15(引用定义不能打断段落)
    '[alpha-def]: ./projects/alpha.md', // 16
    '## 待办', // 17
  ].join('\n'),
  '/w/projects/alpha.md': '# Alpha\n\n回到 [索引](../index.md)\n\n见 [里程碑](#里程碑-2026)\n\n## 里程碑 2026\n',
  '/w/projects/beta.md': '# Beta\n\n[alpha](./alpha.md) [index](../index.md#待办)\n',
  '/w/notes/note-001.md': '# Note 1\n\n[next](note-002.md) ![a](../attachments/img-01.png)\n',
  '/w/notes/note-002.md': '# Note 2\n\n[prev](./note-001.md#topic-1)\n',
  '/w/with space/my note.md': '# My Note\n',
  '/w/orphan.md': '# Orphan\n',
};
/** path 第 line 行里 needle 的位置(`path:行:列`,列 1 起)。 */
const at = (path: string, line: number, needle: string): string =>
  `${path}:${line}:${DOCS[path]!.split('\n')[line - 1]!.indexOf(needle) + 1}`;
const facts = () => new Map(Object.entries(DOCS).map(([p, s]) => [p, markdownDocumentFacts(s)]));
const refs = (target: string) => fileReferencesIn(target, facts(), '/w').map((l) => `${l.path}:${l.line}:${l.column}`);

beforeEach(() => {
  setLocale('en');
  h.docs = { ...DOCS };
  h.gate = null;
  useWorkspaceStore.setState({ root: '/w' });
  useDefinitionPickerStore.getState().close();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('3. 算作引用', () => {
  it('相对 / 带锚点 / 引用定义 / 从别的目录 ../ 与 ./;代码、外链、别的文件不算', () => {
    expect(refs('/w/projects/alpha.md')).toEqual([
      at('/w/index.md', 2, 'projects/alpha.md'),
      at('/w/index.md', 3, 'projects/alpha.md#'),
      at('/w/index.md', 16, './projects'),
      at('/w/projects/beta.md', 3, './alpha.md'),
    ]);
  });
  // 路径补全给含 `<` `>` 的文件名插入 `<./a\<b\>.md>`;lezer 认不出带转义的尖括号目标(源码模式 ⌘ 单击按文字兜底),
  // 此前这里也就收不到 —— 用补全插进去的链接,查找文件引用找不到
  it('尖括号目标里有转义的 `\\<` `\\>`:行内链接、图片、引用定义照样算;代码里的、段落续行的「定义」不算', () => {
    const lines = [
      'see [x] and [i](<./a\\<b\\>.md> "t") ![p](<./p\\>q.png>)',
      '`[c](<./a\\<b\\>.md>)` \\[e](<./a\\<b\\>.md>)',
      '',
      '[x]: <./a\\<b\\>.md>',
      '',
      'para',
      '[y]: <./a\\<b\\>.md>',
    ];
    const col = (line: number, needle: string) => lines[line - 1]!.indexOf(needle) + 1;
    expect(markdownDocumentFacts(lines.join('\n')).links.map((l) => [l.href, l.kind, l.line, l.column, l.endColumn])).toEqual([
      ['./a<b>.md', 'link', 1, col(1, './a'), col(1, '.md>') + 3],
      ['./p>q.png', 'image', 1, col(1, './p'), col(1, '.png>') + 4],
      ['./a<b>.md', 'definition', 4, col(4, './a'), col(4, '.md>') + 3],
    ]);
  });
  it('转义尖括号:连着的几条定义、标题与表格单元格里的链接也算(同源码模式 ⌘ 单击)', () => {
    const src = ['# see [h](<./h\\<1.md>)', '', '| a |', '| - |', '| [t](<./t\\<2.md>) |', '', '[a]: <./x\\<1.md>', '[b]: <./y\\<2.md>', '[c]: ./plain.md', ''].join('\n');
    expect(markdownDocumentFacts(src).links.map((l) => [l.href, l.kind, l.line])).toEqual([
      ['./h<1.md', 'link', 1],
      ['./t<2.md', 'link', 5],
      ['./x<1.md', 'definition', 7],
      ['./y<2.md', 'definition', 8],
      ['./plain.md', 'definition', 9],
    ]);
  });
  it('结果按文档路径排序(与扫描顺序无关),同一文档内按出现顺序', () => {
    const reversed = new Map([...facts()].reverse());
    expect(fileReferencesIn('/w/projects/alpha.md', reversed, '/w').map((l) => `${l.path}:${l.line}`)).toEqual([
      '/w/index.md:2',
      '/w/index.md:3',
      '/w/index.md:16',
      '/w/projects/beta.md:3',
    ]);
  });
  it('尖括号与 percent 编码的空格路径', () => {
    expect(refs('/w/with space/my note.md')).toEqual([at('/w/index.md', 4, 'with space'), at('/w/index.md', 5, 'with%20')]);
  });
  it('省略扩展名(notes/note-001 → note-001.md)与 ./note-001.md#锚点', () => {
    expect(refs('/w/notes/note-001.md')).toEqual([at('/w/index.md', 6, 'notes/'), at('/w/notes/note-002.md', 3, './note-001')]);
  });
  it('/ 开头 = 工作区文件夹', () => {
    expect(refs('/w/projects/beta.md')).toEqual([at('/w/index.md', 7, '/projects')]);
  });
  it('文档自己里的 #锚点 不算;别的文档里带锚点的算', () => {
    expect(refs('/w/index.md')).toEqual([at('/w/projects/alpha.md', 3, '../index'), at('/w/projects/beta.md', 3, '../index')]);
  });
  it('图片(非 Markdown 目标)', () => {
    expect(refs('/w/attachments/img-01.png')).toEqual([at('/w/index.md', 9, 'attachments'), at('/w/notes/note-001.md', 3, '../attachments')]);
  });
  it('位置的结束列 = 链接路径(含锚点)结束;预览 = 该行文字', () => {
    const [first, second] = fileReferencesIn('/w/projects/alpha.md', facts(), '/w');
    const column = '- [项目 Alpha]('.length + 1;
    expect(first).toEqual({
      path: '/w/index.md',
      line: 2,
      column,
      endLine: 2,
      endColumn: column + 'projects/alpha.md'.length,
      preview: '- [项目 Alpha](projects/alpha.md)',
    });
    expect(second!.endColumn - second!.column).toBe('projects/alpha.md#里程碑-2026'.length);
  });
});

describe('4–5. 结果列表', () => {
  const placeholder = () => (screen.getByRole('combobox') as HTMLInputElement).placeholder;

  it('扫描期间列表显示「正在查找」,完成后列出;Enter 跳到链接处(行、列)', async () => {
    let release!: () => void;
    h.gate = new Promise((r) => (release = r));
    render(<DefinitionPickerModal />);
    let done!: Promise<void>;
    act(() => {
      done = findFileReferences('/w/projects/alpha.md');
    });
    expect(await screen.findAllByText('Finding file references…')).toHaveLength(2); // 可见提示 + 常驻结果计数区
    expect(placeholder()).toBe('References to “alpha.md”');
    await act(async () => {
      release();
      await done;
    });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('index.md:2'),
      expect.stringContaining('index.md:3'),
      expect.stringContaining('index.md:16'),
      expect.stringContaining('beta.md:3'),
    ]);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    await act(async () => {});
    expect(h.open).toHaveBeenCalledWith('/w/index.md', { line: 3, column: '- [Alpha 的里程碑]('.length + 1 }, undefined, {
      clampToDocument: true,
    });
  });

  it('只有一条也列出(不直接跳)', async () => {
    render(<DefinitionPickerModal />);
    await act(() => findFileReferences('/w/projects/beta.md'));
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(h.open).not.toHaveBeenCalled();
  });

  it('没有引用 → 关闭列表并提示;没打开文件夹 → 提示', async () => {
    render(<DefinitionPickerModal />);
    await act(() => findFileReferences('/w/orphan.md'));
    expect(useDefinitionPickerStore.getState().isOpen).toBe(false);
    expect(h.info).toHaveBeenCalledWith('No references to “orphan.md” found');
    useWorkspaceStore.setState({ root: null });
    await act(() => findFileReferences('/w/orphan.md'));
    expect(h.info).toHaveBeenLastCalledWith('Open a folder to find file references');
  });

  it('扫描期间关掉列表 → 迟到的结果丢弃,不再打开', async () => {
    let release!: () => void;
    h.gate = new Promise((r) => (release = r));
    const done = findFileReferences('/w/projects/alpha.md');
    await act(async () => {});
    useDefinitionPickerStore.getState().close();
    release();
    await done;
    expect(useDefinitionPickerStore.getState().isOpen).toBe(false);
    expect(useDefinitionPickerStore.getState().locations).toEqual([]);
    expect(h.info).not.toHaveBeenCalled();
  });

  it('扫描期间列表换成了别的结果(如转到定义)→ 迟到的引用结果不覆盖', async () => {
    let release!: () => void;
    h.gate = new Promise((r) => (release = r));
    const done = findFileReferences('/w/projects/alpha.md');
    await act(async () => {});
    const defs = [
      { path: '/w/a.ts', line: 1, column: 1, endLine: 1, endColumn: 2, preview: 'a' },
      { path: '/w/b.ts', line: 1, column: 1, endLine: 1, endColumn: 2, preview: 'b' },
    ];
    useDefinitionPickerStore.getState().show(defs);
    release();
    await done;
    expect(useDefinitionPickerStore.getState().locations).toBe(defs);
    expect(useDefinitionPickerStore.getState().list.kind).toBe('definitions');
  });

  it('转到定义的多结果仍是定义列表的文案', () => {
    render(<DefinitionPickerModal />);
    act(() =>
      useDefinitionPickerStore.getState().show([
        { path: '/w/a.ts', line: 1, column: 1, endLine: 1, endColumn: 2, preview: 'a' },
        { path: '/w/b.ts', line: 1, column: 1, endLine: 1, endColumn: 2, preview: 'b' },
      ]),
    );
    expect(placeholder()).toBe('Select a definition to go to');
  });

  it('结果行的文件名:行号与目录:开头 / 结尾 / 连续空格照原样显示(BDD: file-name-invisible-chars)', () => {
    render(<DefinitionPickerModal />);
    act(() =>
      useDefinitionPickerStore.getState().show([
        { path: '/w/a  b/ x.ts', line: 1, column: 1, endLine: 1, endColumn: 2, preview: 'a' },
        { path: '/w/c/y.ts', line: 1, column: 1, endLine: 1, endColumn: 2, preview: 'b' },
      ]),
    );
    const row = screen.getAllByRole('option')[0]!;
    const span = (text: string) => [...row.querySelectorAll('span')].find((s) => s.textContent === text)!;
    expect(span(' x.ts:1').className.split(' ')).toContain('whitespace-pre');
    const dir = span('a  b').className.split(' ');
    expect(dir).toEqual(expect.arrayContaining(FILE_NAME_TEXT_CLASS.split(' ')));
    expect(dir).not.toContain('truncate');
  });
});

describe('1. 入口', () => {
  const file = (path: string) => ({ path, name: path.split('/').pop()!, isDirectory: false }) as FileEntry;
  const dir = (path: string) => ({ path, name: path.split('/').pop()!, isDirectory: true }) as FileEntry;
  const menuItems = () =>
    Array.from(document.querySelectorAll('[role=menuitem]')).map((el) => el.querySelector('.wm-menu-item__content')?.textContent ?? '');
  function openMenu(target: FileEntry, actions: Partial<ContextMenuActions>, selected: string[] = []) {
    const all = {
      onRename: vi.fn(),
      onNewFile: vi.fn(),
      onNewDir: vi.fn(),
      onCopyPath: vi.fn(),
      onCopyRelativePath: vi.fn(),
      onRevealInFinder: vi.fn(),
      onOpenInTerminal: vi.fn(),
      onTrash: vi.fn(),
      onCut: vi.fn(),
      onCopy: vi.fn(),
      onPaste: vi.fn(),
      onOpenToSide: vi.fn(),
      ...actions,
    } as ContextMenuActions;
    const r = render(
      <ContextMenu target={target} selectedPaths={new Set(selected)} rootPath="/w" actions={all} hasClipboard={false} pluginItems={[]}>
        <div data-testid="trigger">row</div>
      </ContextMenu>,
    );
    fireEvent.contextMenu(r.getByTestId('trigger'));
  }

  it('Markdown / 图片文件:资源管理器右键有「Find File References」(紧随 navigation 组,4_search),点了以该文件查找', () => {
    const onFind = vi.fn();
    openMenu(file('/w/projects/alpha.md'), { onFindFileReferences: onFind, canFindFileReferences: supportsFileReferences });
    const items = menuItems();
    expect(items[0]).toBe('Open to the Side');
    expect(items.slice(2, 4)).toEqual(['Find File References', 'Cut']);
    fireEvent.click(screen.getByText('Find File References'));
    expect(onFind).toHaveBeenCalledWith('/w/projects/alpha.md');
  });
  it('其它文件 / 文件夹 / 多选:没有该项', () => {
    const actions = { onFindFileReferences: vi.fn(), canFindFileReferences: supportsFileReferences };
    openMenu(file('/w/a.ts'), actions);
    expect(menuItems()).not.toContain('Find File References');
    cleanup();
    openMenu(dir('/w/projects'), actions);
    expect(menuItems()).not.toContain('Find File References');
    cleanup();
    openMenu(file('/w/a.md'), actions, ['/w/a.md', '/w/b.md']);
    expect(menuItems()).not.toContain('Find File References');
  });
  it('支持的文件:Markdown 与图片;无标题文件不支持', () => {
    expect(supportsFileReferences('/w/a.md')).toBe(true);
    expect(supportsFileReferences('/w/a.MARKDOWN')).toBe(true);
    expect(supportsFileReferences('/w/i.png')).toBe(true);
    expect(supportsFileReferences('/w/a.ts')).toBe(false);
  });
  it('命令 markdown.findAllFileReferences:活动编辑器是 Markdown 时可用,作用于它', async () => {
    const spec = editorCommandSpecs('mac').find((c) => c.id === FIND_ALL_FILE_REFERENCES_COMMAND_ID)!;
    expect(spec.hotkey).toBeUndefined();
    useEditorStore.setState({ tabs: [], activeTabId: null });
    expect(spec.precondition?.()).toBe(false);
    useEditorStore.getState().openTab(createTab('/w/a.ts', ''));
    expect(spec.precondition?.()).toBe(false);
    useEditorStore.getState().openTab(createTab('/w/projects/beta.md', DOCS['/w/projects/beta.md']!));
    expect(spec.precondition?.()).toBe(true);
    render(<DefinitionPickerModal />);
    await act(async () => {
      spec.fn();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect((screen.getByRole('combobox') as HTMLInputElement).placeholder).toBe('References to “beta.md”');
  });
});
