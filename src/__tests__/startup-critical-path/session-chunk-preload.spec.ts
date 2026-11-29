// BDD:启动按上次会话预取首屏面板 chunk(编辑器面板 + 各组活动 tab 的引擎,活动组优先 / 空会话 → 欢迎页)。见同目录 README 第 4 条。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  editor: vi.fn(() => Promise.resolve()),
  code: vi.fn(() => Promise.resolve()),
  milkdown: vi.fn(() => Promise.resolve()),
  search: vi.fn(() => Promise.reject(new Error('chunk'))),
  welcome: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/panels/Editor/editor-engine-loaders', () => ({
  loadEditorPanelModule: h.editor,
  loadCodeEditorModule: h.code,
  loadMilkdownEditorModule: h.milkdown,
  loadSearchEditorModule: h.search,
}));
vi.mock('@/core-plugins/WelcomePlugin', () => ({ preloadWelcomePage: h.welcome }));

import { preloadStartupChunks, startupChunksForSession } from '@/shell/startup-chunk-preload';

const ok = (windows: unknown[]) => ({ ok: true, data: { version: 3, windows } });
const win = (windowSeq: number, editor: unknown) => ({ windowSeq, editor });

beforeEach(() => vi.clearAllMocks());

describe('startupChunksForSession', () => {
  it('有编辑器 tab → 编辑器面板 + 活动 tab 的引擎(会话未记模式按默认 source:Markdown 也用 CodeEditor)', () => {
    expect(startupChunksForSession(ok([win(0, { openFilePaths: ['/a.md', '/b.ts'], activePath: '/a.md' })]), 0, false))
      .toEqual(['editor', 'code']);
  });

  it('Markdown 编辑 / 预览模式 → Milkdown;没记活动 tab 取第一个', () => {
    expect(startupChunksForSession(ok([win(0, { openFilePaths: ['/a.md'], activePath: '/a.md', mode: 'edit' })]), 0, false))
      .toEqual(['editor', 'milkdown']);
    expect(startupChunksForSession(ok([win(0, { openFilePaths: ['/a.md', '/b.ts'], activePath: null, mode: 'preview' })]), 0, false))
      .toEqual(['editor', 'milkdown']);
  });

  it('多个编辑器组 → 各组活动 tab 的引擎,活动组在前、去重;图片无引擎;搜索编辑器', () => {
    const editor = {
      openFilePaths: ['/a.ts', '/b.md', '/c.png', '/d.code-search'],
      activePath: '/a.ts',
      mode: 'edit',
      activeGroup: 'g2',
      groups: [
        { id: 'g1', openFilePaths: ['/a.ts'], activePath: '/a.ts' },
        { id: 'g2', openFilePaths: ['/b.md'], activePath: '/b.md' },
        { id: 'g3', openFilePaths: ['/c.png'], activePath: '/c.png' },
        { id: 'g4', openFilePaths: ['/d.code-search'], activePath: null },
        { id: 'g5', openFilePaths: ['/e.ts'], activePath: '/e.ts' },
      ],
    };
    expect(startupChunksForSession(ok([win(0, editor)]), 0, false)).toEqual(['editor', 'milkdown', 'code', 'search']);
  });

  it('按本窗口 windowSeq 取段', () => {
    const r = ok([win(0, { openFilePaths: [] }), win(2, { openFilePaths: ['/x.ts'], activePath: '/x.ts' })]);
    expect(startupChunksForSession(r, 2, false)).toEqual(['editor', 'code']);
    expect(startupChunksForSession(r, 0, false)).toEqual(['welcome']);
  });

  it('空会话 / 无段 / 新窗口(fresh)/ 读失败 / 无文件 / 畸形数据 → 欢迎页', () => {
    const withTabs = ok([win(0, { openFilePaths: ['/a.ts'], activePath: '/a.ts' })]);
    expect(startupChunksForSession(withTabs, 0, true)).toEqual(['welcome']);
    expect(startupChunksForSession(ok([]), 0, false)).toEqual(['welcome']);
    expect(startupChunksForSession(ok([win(0, undefined)]), 0, false)).toEqual(['welcome']);
    expect(startupChunksForSession({ ok: false, error: { code: 'x' } }, 0, false)).toEqual(['welcome']);
    expect(startupChunksForSession({ ok: true, data: null }, 0, false)).toEqual(['welcome']);
    expect(startupChunksForSession(undefined, 0, false)).toEqual(['welcome']);
    expect(startupChunksForSession(ok([win(0, { openFilePaths: 'oops' })]), 0, false)).toEqual(['welcome']);
    expect(startupChunksForSession(ok([win(0, { openFilePaths: [42], activePath: 7 })]), 0, false)).toEqual(['editor']);
  });
});

describe('preloadStartupChunks', () => {
  it('按顺序发起对应 chunk 的预取,失败吞掉', async () => {
    preloadStartupChunks(['editor', 'milkdown', 'search']);
    expect(h.editor.mock.invocationCallOrder[0]!).toBeLessThan(h.milkdown.mock.invocationCallOrder[0]!);
    expect(h.search).toHaveBeenCalledTimes(1);
    expect(h.code).not.toHaveBeenCalled();
    expect(h.welcome).not.toHaveBeenCalled();
    await Promise.resolve(); // search 的 rejection 已被吞掉(否则 vitest 报 unhandled rejection)
    preloadStartupChunks(['welcome']);
    expect(h.welcome).toHaveBeenCalledTimes(1);
  });
});
