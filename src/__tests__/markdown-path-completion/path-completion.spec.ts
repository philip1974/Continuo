// @vitest-environment jsdom
// BDD: markdown-path-completion —— 上下文 / 触发 / 目录 / 转义 / 本文档与另一篇的标题 / 工作区标题 / 图片 / 设置。纯逻辑 + 真实
// CodeMirror(补全源经 languageData 挂上,同 CodeEditor)。工作区索引换成内存替身。见同目录 README。
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { pickLanguage } from '@/panels/Editor/CodeEditor';
import { EditorView } from '@codemirror/view';
import {
  autocompletion,
  closeCompletion,
  completionStatus,
  CompletionContext,
  startCompletion,
  type Completion,
  type CompletionResult,
  type CompletionSource,
} from '@codemirror/autocomplete';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import {
  markdownDocumentFacts,
  type MarkdownDocumentFacts,
} from '@/panels/Editor/markdown-workspace-index';

const ROOT = '/w';
const FILES: Record<string, string> = {
  '/w/index.md': '# 索引\n\n## 待办\n',
  '/w/notes/note-001.md': '# Note 1\n\n## Topic 1\n',
  '/w/notes/note-002.md': '# Note 2\n\n## Topic 2\n',
  '/w/notes/deep/x.md': '# X\n',
  '/w/with space/my note.md': '# My Note\n\n## Section Two\n',
  '/w/special/a&b (1).md': '# A&B\n',
  '/w/special/c(.md': '# C\n',
  '/w/special/100%.md': '# P\n',
  '/w/attachments/img-01.png': '',
  '/w/readme.txt': 'plain',
};
const fileList = (): QuickOpenFile[] =>
  Object.keys(FILES).map((absPath) => {
    const relPath = absPath.slice(ROOT.length + 1);
    return {
      absPath,
      relPath,
      relPathLower: relPath.toLowerCase(),
      name: absPath.slice(absPath.lastIndexOf('/') + 1),
    };
  });
const factsCalls: string[] = [];
const fakeIndex = {
  files: vi.fn(async () => ({ ok: true as const, data: fileList() })),
  facts: vi.fn(async (_root: string, p: string): Promise<MarkdownDocumentFacts | null> => {
    factsCalls.push(p);
    return p in FILES ? markdownDocumentFacts(FILES[p]!) : null;
  }),
  factsOf: vi.fn(async (_root: string, paths: readonly string[]) => {
    const m = new Map<string, MarkdownDocumentFacts>();
    for (const p of paths) if (p in FILES) m.set(p, markdownDocumentFacts(FILES[p]!));
    return m;
  }),
};
vi.mock('@/panels/Editor/markdown-workspace-index', async (orig) => ({
  ...(await orig<typeof import('@/panels/Editor/markdown-workspace-index')>()),
  markdownWorkspaceIndex: () => fakeIndex,
}));

import {
  directoryEntries,
  markdownPathCompletion,
  markdownPathCompletions,
  pathCompletionContextAt,
  pathInsertText,
} from '@/panels/Editor/codemirror-markdown-path-completion';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import { MARKDOWN_SUGGEST_PATHS_ENABLED } from '@/plugins/settings/core-setting-specs';
import { useWorkspaceStore } from '@/stores/workspace.store';

const DOC_PATH = '/w/index.md';

/** 工作区外的目录(直接读目录的替身)。 */
const OUTSIDE: Record<string, readonly { name: string; isDirectory: boolean }[]> = {
  '/out': [
    { name: 'sub', isDirectory: true },
    { name: 'out.md', isDirectory: false },
    { name: 'sibling.md', isDirectory: false },
  ],
  '/out/sub': [{ name: 'deep.md', isDirectory: false }],
};
const readDirCalls: string[] = [];

const sources = (documentPath = DOC_PATH, root: string | null = ROOT) => ({
  documentPath,
  root,
  files: async () => fileList(),
  facts: async (p: string) => (p in FILES ? markdownDocumentFacts(FILES[p]!) : null),
  factsOf: async (paths: readonly string[]) => {
    const m = new Map<string, MarkdownDocumentFacts>();
    for (const p of paths) if (p in FILES) m.set(p, markdownDocumentFacts(FILES[p]!));
    return m;
  },
  readDirectory: async (dir: string) => {
    readDirCalls.push(dir);
    return OUTSIDE[dir] ?? null;
  },
});

/** 当前文档(documentPath 的内容)末尾再加一行 marked(`|` 标光标)→ 补全结果;from / to 换算成相对 marked 行首。 */
async function complete(
  marked: string,
  documentPath = DOC_PATH,
  root: string | null = ROOT,
): Promise<CompletionResult | null> {
  const head = `${FILES[documentPath] ?? ''}\n`;
  const pos = marked.indexOf('|');
  const text = head + marked.slice(0, pos) + marked.slice(pos + 1);
  const r = await markdownPathCompletions(text, head.length + pos, sources(documentPath, root));
  return r && { ...r, from: r.from - head.length, to: (r.to ?? head.length + pos) - head.length };
}
const labels = (r: CompletionResult | null): string[] =>
  (r?.options ?? []).map((o) => o.displayLabel ?? o.label);
const option = (r: CompletionResult | null, label: string): Completion => {
  const o = r?.options.find((x) => (x.displayLabel ?? x.label) === label);
  if (!o) throw new Error(`no option ${label}: ${labels(r).join(', ')}`);
  return o;
};

beforeEach(() => {
  useSettingsValuesStore.setState({ values: {} });
  useWorkspaceStore.setState({ root: ROOT });
  factsCalls.length = 0;
  readDirCalls.length = 0;
});

describe('1. 上下文', () => {
  it('链接 / 图片 / 尖括号 / 引用定义的目标里才给', () => {
    expect(pathCompletionContextAt('see [t](no', ')')).toMatchObject({
      kind: 'link',
      linkPrefix: 'no',
      isImageLink: false,
    });
    expect(pathCompletionContextAt('![a](att', '')).toMatchObject({
      kind: 'link',
      isImageLink: true,
    });
    expect(pathCompletionContextAt('[t](<with sp', '>')).toMatchObject({
      linkPrefix: 'with sp',
      isAngleBracketPath: true,
    });
    expect(pathCompletionContextAt('[id]: ./no', '')).toMatchObject({
      kind: 'definition',
      linkPrefix: './no',
    });
    expect(pathCompletionContextAt('[t](a#b', '')).toMatchObject({
      anchorInfo: { beforeAnchor: 'a', anchorPrefix: 'b' },
    });
  });
  it('正文、脚注定义、URL 不给;光标后的同一目标文字记为后缀', () => {
    expect(pathCompletionContextAt('plain text/', '')).toBeUndefined();
    expect(pathCompletionContextAt('[^1]: no', '')).toBeUndefined();
    expect(pathCompletionContextAt('[t](https://x', '')).toBeUndefined();
    expect(pathCompletionContextAt('[t](mailto:a', '')).toBeUndefined();
    expect(pathCompletionContextAt('[t](a', 'bc) tail')?.linkSuffix).toBe('bc');
  });
});

describe('3–5. 空目标 / 目录', () => {
  it('空目标:本文档标题 + 本目录的文件夹与文件(文件夹在前)', async () => {
    const r = await complete('[t](|)');
    expect(labels(r).slice(0, 2)).toEqual(['#索引', '#待办']);
    expect(labels(r)).toEqual(
      expect.arrayContaining([
        'attachments/',
        'notes/',
        'special/',
        'with space/',
        'index.md',
        'readme.txt',
      ]),
    );
    expect(labels(r).indexOf('notes/')).toBeLessThan(labels(r).indexOf('index.md'));
    expect(option(r, '#待办').detail).toBe('## 待办');
  });
  it('notes/ → 下一级(含子文件夹);替换范围从最后一个 / 之后到光标', async () => {
    const r = await complete('[t](notes/no|)');
    expect(labels(r)).toEqual(['deep/', 'note-001.md', 'note-002.md']);
    expect(r?.from).toBe('[t](notes/'.length);
    expect(r?.to).toBe('[t](notes/no'.length);
  });
  it('../ 上一级;/ 开头 = 工作区文件夹;出了工作区 → 直接读那个目录(VSCode readDirectory)', async () => {
    expect(labels(await complete('[t](../|', '/w/notes/note-001.md'))).toContain('index.md');
    expect(labels(await complete('[t](/notes/|', '/w/notes/deep/x.md'))).toEqual([
      'deep/',
      'note-001.md',
      'note-002.md',
    ]);
    expect(readDirCalls).toEqual([]); // 工作区内不读目录(用工作区文件列表)
    expect(labels(await complete('[t](../../|', '/w/notes/note-001.md'))).toEqual([]);
    expect(readDirCalls).toEqual(['/']);
  });
  it('工作区外的文档:`./` 列出它所在目录,`./sub/` 下一级;读不了 → 不给', async () => {
    expect(labels(await complete('[t](./|', '/out/out.md'))).toEqual([
      'sub/',
      'out.md',
      'sibling.md',
    ]);
    expect(labels(await complete('[t](./sub/|', '/out/out.md'))).toEqual(['deep.md']);
    expect(await complete('[t](./nope/|', '/out/out.md')).toBeNull();
  });
  it('没有工作区:本文档标题 + 本文档所在目录', async () => {
    expect(labels(await complete('[t](|', '/out/out.md', null))).toEqual([
      'sub/',
      'out.md',
      'sibling.md',
    ]);
    expect(labels(await complete('[t](|', DOC_PATH, null))).toEqual(['#索引', '#待办']); // /w 读不了(替身里没有)
  });
});

describe('6. 转义', () => {
  it('空格 → %20、% → %25、括号不配对 → 反斜杠;尖括号路径只转义 < >', () => {
    expect(pathInsertText({ isAngleBracketPath: false }, 'my note.md')).toBe('my%20note.md');
    expect(pathInsertText({ isAngleBracketPath: false }, '100%.md')).toBe('100%25.md');
    expect(pathInsertText({ isAngleBracketPath: false }, 'a&b (1).md')).toBe('a&b%20(1).md');
    expect(pathInsertText({ isAngleBracketPath: false }, 'c(.md')).toBe('c\\(.md');
    expect(pathInsertText({ isAngleBracketPath: true }, 'my <note>.md')).toBe('my \\<note\\>.md');
  });
  it('补全项插入转义后的文字,文件夹带 /', async () => {
    const r = await complete('[t](|');
    expect(option(r, 'with space/').apply).toBeTypeOf('function');
    const s = await complete('[t](special/|');
    expect(option(s, 'a&b (1).md').apply).toBe('a&b%20(1).md');
    expect(option(s, 'c(.md').apply).toBe('c\\(.md');
    expect(option(s, '100%.md').apply).toBe('100%25.md');
    const a = await complete('[t](<with space/|>)');
    expect(option(a, 'my note.md').apply).toBe('my note.md');
  });
  it('目录内容由文件列表推出', () => {
    expect(directoryEntries(fileList(), '/w/notes').map((e) => e.name)).toEqual([
      'deep',
      'note-001.md',
      'note-002.md',
    ]);
  });
  // 边界审计第 104 轮:磁盘上 NFD 名的文件夹(mac 上的韩文 / 带重音的名字)。候选名是 NFC,选中后键入的路径也是 NFC ——
  // 此前与磁盘原样(NFD)的 absPath 逐码元比较,下一级是空列表
  describe('macOS', () => {
    pinNavigatorPlatform('MacIntel');
    it('磁盘上 NFD 名的文件夹:按 NFC 写法的目录也能列出下一级', () => {
      const nfd = '한글'.normalize('NFD');
      const cafe = 'café'.normalize('NFD');
      const files: QuickOpenFile[] = [
        `/w/${nfd}/a.md`,
        `/w/${nfd}/sub/b.md`,
        `/w/${cafe}/c.md`,
      ].map((absPath) => ({
        absPath,
        relPath: absPath.slice(3),
        relPathLower: absPath.slice(3).toLowerCase(),
        name: absPath.slice(absPath.lastIndexOf('/') + 1),
      }));
      expect(directoryEntries(files, '/w').map((e) => e.name)).toEqual([
        'café'.normalize('NFC'),
        '한글'.normalize('NFC'),
      ]);
      expect(directoryEntries(files, `/w/${'한글'.normalize('NFC')}`).map((e) => e.name)).toEqual([
        'sub',
        'a.md',
      ]);
      expect(directoryEntries(files, `/w/${nfd}`).map((e) => e.name)).toEqual(['sub', 'a.md']);
      expect(directoryEntries(files, `/w/${'café'.normalize('NFC')}`).map((e) => e.name)).toEqual([
        'c.md',
      ]);
    });
  });
});

describe('7–10. 标题', () => {
  it('#:本文档标题,替换 # 起到光标', async () => {
    const r = await complete('[t](#待|)');
    expect(labels(r)).toEqual(['#索引', '#待办']);
    expect(r?.from).toBe('[t]('.length);
    expect(option(r, '#待办').apply).toBe('#待办');
  });
  it('路径#:另一篇的标题(省略扩展名 / 编码路径也认),替换 # 之后', async () => {
    const r = await complete('[t](notes/note-001.md#|)');
    expect(labels(r)).toEqual(['#note-1', '#topic-1']);
    expect(r?.from).toBe('[t](notes/note-001.md'.length);
    expect(labels(await complete('[t](notes/note-002#|)'))).toEqual(['#note-2', '#topic-2']);
    expect(labels(await complete('[t](with%20space/my%20note.md#|)'))).toEqual([
      '#my-note',
      '#section-two',
    ]);
    expect(labels(await complete('[t](/notes/note-001.md#|)', '/w/notes/deep/x.md'))).toEqual([
      '#note-1',
      '#topic-1',
    ]);
  });
  it('路径#:目标不存在 / 不是 Markdown → 不给', async () => {
    expect(await complete('[t](nope.md#|)')).toBeNull();
    expect(await complete('[t](readme.txt#|)')).toBeNull();
  });
  it('##:本文档标题(插入 #slug,排前)+ 其它 Markdown 的标题(插入 相对路径#slug)', async () => {
    const r = await complete('[t](##|)', '/w/notes/note-001.md');
    const own = option(r, '#topic-1');
    expect(own.apply).toBe('#topic-1');
    expect(own.boost).toBe(1);
    const other = r!.options.find((o) => o.apply === '../index.md#待办');
    expect(other?.displayLabel).toBe('#待办');
    expect(other?.label).toBe('##待办');
    expect(r!.options.some((o) => o.apply === '../with%20space/my%20note.md#section-two')).toBe(
      true,
    );
    expect(r?.from).toBe('[t]('.length);
  });
  it('图片链接只给路径,# 不给标题', async () => {
    expect(labels(await complete('![a](attachments/|'))).toEqual(['img-01.png']);
    expect(labels(await complete('![a](|')).some((l) => l.startsWith('#'))).toBe(false);
    expect(await complete('![a](#|')).toBeNull();
  });
});

describe('2 / 5 / 11. 编辑器里(CodeMirror 补全源)', () => {
  let view: EditorView | null = null;
  afterEach(() => {
    view?.destroy();
    view = null;
  });
  function mount(marked: string): EditorView {
    const pos = marked.indexOf('|');
    const doc = marked.slice(0, pos) + marked.slice(pos + 1);
    view = new EditorView({
      state: EditorState.create({
        doc,
        selection: EditorSelection.cursor(pos),
        extensions: [
          autocompletion(),
          markdownPathCompletion({ documentPath: () => DOC_PATH, markdown: true }),
        ],
      }),
      parent: document.body,
    });
    return view;
  }
  async function query(v: EditorView, explicit: boolean): Promise<CompletionResult | null> {
    const pos = v.state.selection.main.head;
    const [source] = v.state.languageDataAt<CompletionSource>('autocomplete', pos);
    return (await source!(new CompletionContext(v.state, pos, explicit))) ?? null;
  }

  it('键入 / . # 或 ⌃Space 才给;直接键入字母不给', async () => {
    expect(await query(mount('[t](notes/|'), false)).not.toBeNull();
    expect(await query(mount('[t](#|'), false)).not.toBeNull();
    expect(await query(mount('[t](.|'), false)).not.toBeNull();
    expect(await query(mount('[t](n|'), false)).toBeNull();
    expect(await query(mount('[t](n|'), true)).not.toBeNull();
    expect(await query(mount('[t](|'), true)).not.toBeNull();
  });
  it('选中文件夹:插入 名称/ 并继续补全', async () => {
    const v = mount('[t](|)');
    const r = await query(v, true);
    const folder = option(r, 'notes/');
    expect(typeof folder.apply).toBe('function');
    (folder.apply as (view: EditorView, c: Completion, from: number, to: number) => void)(
      v,
      folder,
      r!.from,
      r!.to ?? r!.from,
    );
    expect(v.state.doc.toString()).toBe('[t](notes/)');
    expect(completionStatus(v.state)).not.toBeNull();
  });
  it('输入法组字:组字前列表开着、组字结束后列表没了且仍在链接目标里 → 重新请求;组字前没开 / 已离开链接 → 不请求', async () => {
    vi.useFakeTimers();
    try {
      const v = mount('[t](notes/|');
      startCompletion(v);
      await vi.advanceTimersByTimeAsync(200);
      expect(completionStatus(v.state)).toBe('active');
      v.contentDOM.dispatchEvent(new Event('compositionstart'));
      // 组字中途的文字让列表作废(CodeMirror 的非显式重查被「只认触发字符」拦下);组字结果 `note` 仍匹配目录里的文件
      v.dispatch({
        changes: { from: v.state.selection.main.head, insert: 'note' },
        selection: { anchor: v.state.selection.main.head + 4 },
      });
      closeCompletion(v);
      expect(completionStatus(v.state)).toBeNull();
      v.contentDOM.dispatchEvent(new Event('compositionend'));
      await vi.advanceTimersByTimeAsync(300);
      expect(completionStatus(v.state)).toBe('active');

      // 组字前列表没开 → 组字结束不弹
      closeCompletion(v);
      v.contentDOM.dispatchEvent(new Event('compositionstart'));
      v.contentDOM.dispatchEvent(new Event('compositionend'));
      await vi.advanceTimersByTimeAsync(300);
      expect(completionStatus(v.state)).toBeNull();

      // 组字结束时已不在链接目标里(键入了 `)`)→ 不弹
      startCompletion(v);
      await vi.advanceTimersByTimeAsync(200);
      expect(completionStatus(v.state)).toBe('active');
      v.contentDOM.dispatchEvent(new Event('compositionstart'));
      v.dispatch({
        changes: { from: v.state.selection.main.head, insert: ') x' },
        selection: { anchor: v.state.selection.main.head + 3 },
      });
      closeCompletion(v);
      v.contentDOM.dispatchEvent(new Event('compositionend'));
      await vi.advanceTimersByTimeAsync(300);
      expect(completionStatus(v.state)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it('Markdown 源码视图没有 HTML 标签补全:`[x](<` ⌃Space 只有路径与标题(VSCode 的 Markdown 不补 HTML 标签)', () => {
    const doc = '[x](<';
    const state = EditorState.create({
      doc,
      extensions: [
        pickLanguage('a.md'),
        markdownPathCompletion({ documentPath: () => DOC_PATH, markdown: true }),
      ],
    });
    ensureSyntaxTree(state, doc.length, 5000);
    expect(state.languageDataAt('autocomplete', doc.length)).toHaveLength(1);
    expect(
      EditorState.create({ doc: '<di', extensions: pickLanguage('a.md') }).languageDataAt(
        'autocomplete',
        3,
      ),
    ).toEqual([]);
  });
  it('设置 markdown.suggest.paths.enabled 关 → 不给;非 Markdown 视图没有该补全源', async () => {
    useSettingsValuesStore.setState({ values: { [MARKDOWN_SUGGEST_PATHS_ENABLED.id]: false } });
    expect(await query(mount('[t](|'), true)).toBeNull();
    expect(MARKDOWN_SUGGEST_PATHS_ENABLED.default).toBe(true);
    expect(markdownPathCompletion({ documentPath: () => '/w/a.ts', markdown: false })).toEqual([]);
  });
});
