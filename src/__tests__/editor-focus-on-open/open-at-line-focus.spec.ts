// @vitest-environment jsdom
// 带行号的打开(openFileInEditor:搜索结果双击 / Enter、搜索编辑器、⌘P `文件:行`、转到定义、Markdown `#L` 链接)定位后是否聚焦:
// 焦点意图在调用那一刻(打开 / 读盘的 await 之前)记下,定位时焦点已被用户移到别处的输入框(如 ⇧⌘F 搜索框)→ 只定位不聚焦
//(VSCode doOpenEditor:await doSetInput 前 getActiveElement,之后 shouldRestoreFocus)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorView } from '@codemirror/view';

const h = vi.hoisted(() => ({
  release: null as (() => void) | null,
  scrollToLine: vi.fn((..._args: unknown[]) => 'applied' as const),
}));
vi.mock('@/panels/Editor/editor-file-actions', async (orig) => ({
  ...(await orig<object>()),
  // 读盘:由测试放行(期间用户可能移动焦点)
  openFileByPath: vi.fn(
    (p: string) =>
      new Promise((resolve) => {
        h.release = () => resolve({ ok: true, data: undefined, path: p });
      }),
  ),
}));
vi.mock('@/panels/Editor/markdown-reveal-registry', () => ({ revealInMarkdown: vi.fn(async () => 'applied'), markdownViewLine: () => null }));
vi.mock('@/panels/Editor/scrollToLine', () => ({ scrollToLine: h.scrollToLine }));
vi.mock('@/panels/Editor/editor-engine-loaders', async (orig) => ({
  ...(await orig<object>()),
  preloadCodeEditorEngine: vi.fn(async () => undefined),
}));
vi.mock('@/lib/co-api', () => ({ coApi: { fs: { readFile: vi.fn(), writeFile: vi.fn() } } }));

import { openFileInEditor } from '@/plugins/co-app';
import { useEditorStore } from '@/stores/editor.store';
import { revealInMarkdown, type MarkdownRevealTarget } from '@/panels/Editor/markdown-reveal-registry';

const TS = '/work/b.ts';
const MD = '/work/readme.md';
const tab = (id: string) => ({ id, filePath: id, content: 'a\nb\nc\n', originalContent: 'a\nb\nc\n', dirty: false });

let host: HTMLElement;
beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement('div');
  host.innerHTML = '<div role="tree" tabindex="0"></div><input aria-label="搜索">';
  document.body.appendChild(host);
  host.querySelector<HTMLElement>('[role=tree]')!.focus();
});
afterEach(() => host.remove());

async function openThenMaybeMoveFocus(path: string, move: boolean): Promise<void> {
  const done = openFileInEditor(path, { line: 2 }, { preview: false });
  if (move) host.querySelector('input')!.focus(); // 读盘期间按 ⇧⌘F
  // 读盘完成:标签已开、视图已登记
  useEditorStore.setState({ tabs: [tab(path)], activeTabId: path, mode: 'edit' } as Partial<
    ReturnType<typeof useEditorStore.getState>
  >);
  if (!path.endsWith('.md')) useEditorStore.getState().registerView(path, { state: {} } as unknown as EditorView);
  await vi.waitFor(() => expect(h.release).not.toBeNull());
  h.release!();
  h.release = null;
  await done;
}

describe('带行号打开后的聚焦', () => {
  it('代码文件:读盘期间焦点被移到别处的输入框 → 定位但不聚焦(scrollToLine focus:false)', async () => {
    await openThenMaybeMoveFocus(TS, true);
    expect(h.scrollToLine).toHaveBeenCalledTimes(1);
    expect(h.scrollToLine.mock.calls[0]![4]).toMatchObject({ focus: false });
  });

  it('代码文件:焦点没动 → 定位并聚焦', async () => {
    await openThenMaybeMoveFocus(TS, false);
    expect(h.scrollToLine).toHaveBeenCalledTimes(1);
    expect(h.scrollToLine.mock.calls[0]![4]).toEqual({ source: 'navigation' }); // 缺省聚焦(source 见 editor-navigation-history)
  });

  it('Markdown(编辑 / 预览):定位那一刻按焦点意图判断 —— 焦点被移走 → 不聚焦;没动 → 聚焦', async () => {
    await openThenMaybeMoveFocus(MD, true);
    const moved = vi.mocked(revealInMarkdown).mock.calls[0]![1] as MarkdownRevealTarget;
    expect(typeof moved.focus).toBe('function');
    expect((moved.focus as () => boolean)()).toBe(false);

    host.querySelector<HTMLElement>('[role=tree]')!.focus();
    await openThenMaybeMoveFocus(MD, false);
    const kept = vi.mocked(revealInMarkdown).mock.calls[1]![1] as MarkdownRevealTarget;
    expect((kept.focus as () => boolean)()).toBe(true);
  });
});
